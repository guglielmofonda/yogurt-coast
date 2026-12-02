import type { Meeting } from './store'
import { AUTO_RECORD_IDLE_MS, callAppName, callGone, decide, ended, windowGone, type Prompt, type Signals } from './detect'
import type { MeetRoom } from './meetPresence'
import type { Reading } from './detectSignals'

/** Everything the watcher needs from outside, so tests and fake mode can stand in */
export type WatchDeps = {
  read(now: number, target?: MeetRoom): Promise<Reading>
  now(): number
  active(): Meeting | null
  bindApp(id: string, app: string): Meeting | undefined
  /** offer to take notes */
  offer(p: Prompt): void
  autoStartOn?(): boolean
  autoStart?(p: Prompt): Meeting
  /** the first run is set up (onboarding done): until then no call is offered, the mic and models may not be ready */
  ready?(): boolean
  /** ask whether to stop */
  askStop(m: Meeting): void
  /** take down whichever card is up */
  hide(): void
  /** ms both tracks have been quiet; capture plugs in later (0 until then) */
  silentMs?(automaticallyStarted: boolean): number
  /** stop the recording because its call ended (no question asked) */
  autoStop?(m: Meeting, reason: 'call-ended' | 'idle'): void
  /** the "Stop recording when the call ends" setting; off or missing: ask instead */
  autoStopOn?(): boolean
  /** how long the call must be gone (CALL_GONE_MS unless fake mode says) */
  graceMs?: number
  /** the call names reader's view of the meeting's call window: null before a call window with people was seen */
  callWindow?(meetingId: string): { goneMs: number; closedMs?: number } | null
}

const SNOOZE = 5 * 60_000

/** how long a call app must be off the mic before its call is over and the next one is offered again */
export const NEW_CALL_MS = 2 * 60_000

export class Watcher {
  readonly dismissed = new Set<string>()
  private shown: string | null = null // key of the start card, or 'stop'
  private triedAutoStart = false
  private busy = false
  private rec: { id: string; lastMic: number; snoozeUntil: number; /** the call app was on the mic during this recording */ seen: boolean; stopped: boolean; releasedAtEnd?: boolean; /** started without a call app (New note, the agenda): stopped by itself only once its call window is gone */ byHand: boolean; /** when the window-gone line last went to the log */ windowLogAt?: number } | null = null

  /** call apps on the mic at the last look before recording: a recording started from the card belongs to that call */
  private idleMic = new Set<string>()
  private idleCall: { app: string; at: number } | null = null
  /** a recording was going at the last look */
  private wasRecording = false
  private automaticRecording: string | null = null
  private meet: (MeetRoom & { at: number }) | undefined
  private leftMeetAt: number | undefined
  private lastMeetPoll: number | undefined
  private waitForMicRelease: string | undefined
  /**
   * The calls already offered, by app, with when the app last held the mic. Zoom lets go of the mic for a moment when a
   * headset changes or someone toggles mute, and the calendar event can end while the call goes on: none of that is a
   * new call. A call is over only after NEW_CALL_MS off the mic, so each call gets one offer, never a stream of them.
   */
  private calls = new Map<string, { last: number; key: string; at: number }>()
  private shownApp: string | null = null

  constructor(private d: WatchDeps) {}

  /** recordings started with Join and record: plainly a call, so it may stop by itself once that call has ended (#100) */
  private joins = new Set<string>()
  joined(meetingId: string) { this.joins.add(meetingId) }
  /** the person closed the start card */
  dismiss(key: string) { this.dismissed.add(key); this.shown = null }
  /** "Keep going": ask again in a while, not every tick */
  keepGoing() { if (this.rec) this.rec.snoozeUntil = this.d.now() + SNOOZE; this.shown = null }
  /** Close: no more stop questions during this recording. */
  dismissStop() { if (this.rec) this.rec.snoozeUntil = Infinity; this.shown = null }
  /** the card went away by an action, or a recording started or stopped (a resumed note is watched afresh); a recording
   *  closes its call, even one too short for a look to see, so the next call gets its own offer */
  cleared() { this.shown = null; this.rec = null; this.calls.clear() }

  finished(m: Meeting) {
    const hold = this.automaticRecording === m.id || this.d.autoStartOn?.()
    const now = this.d.now()
    const last = this.rec?.lastMic ?? now
    const app = m.app ?? (this.idleCall && now - this.idleCall.at <= 6000 ? this.idleCall.app : null)
    const room = this.meet
    const released = this.rec?.releasedAtEnd
    this.meet = undefined; this.leftMeetAt = undefined; this.lastMeetPoll = undefined
    this.automaticRecording = null
    this.cleared()
    if (!hold || !app) return
    // A stopped call may still hold the mic. Keep its identity even if the user pressed Stop before the next tick.
    this.wasRecording = false
    if (released === false) this.waitForMicRelease = app
    if (!released && (room || now - last < NEW_CALL_MS)) {
      const key = room ? `meet:${room.bundleId}:${room.room}` : m.eventId ? `event:${m.eventId}:${m.eventStartedAt}` : app
      this.calls.set(app, { last: room ? now : last, key, at: now })
    }
  }

  /** someone is on a call now: recording, or a call app on the mic (card closed or never clicked) */
  onCall(): boolean { return !!this.d.active() || this.idleMic.size > 0 }

  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const now = this.d.now()
      const before = this.d.active()
      const target = before && this.meet && (this.rec?.id === before.id || now - this.meet.at < 6000) ? this.meet : undefined
      const reading = await this.d.read(now, target)
      const rec = this.d.active()
      if (before?.id !== rec?.id) return
      const s: Signals = { ...reading, recording: !!rec }
      const justStopped = this.wasRecording && !rec
      this.wasRecording = !!rec
      if (rec) this.recording(rec, s, now)
      else this.idle(s, now, justStopped)
    } finally { this.busy = false }
  }

  private idle(s: Signals, now: number, justStopped = false) {
    this.rec = null
    this.leftMeetAt = undefined; this.lastMeetPoll = undefined
    this.meet = s.meet?.state === 'active' ? { ...s.meet, at: now } : undefined
    // the recording just ended while its call app still holds the mic (Finish in Yogurt, then Zoom closes a few seconds
    // later): that call is done, as if its card were closed. It is forgiven once the app lets go of the mic, as below.
    // A recording ending closes its call: once the app lets go of the mic, the next call is new (back-to-back meetings)
    if (justStopped) this.calls.clear()
    if (justStopped) for (let p = decide(s, now, this.dismissed); p; p = decide(s, now, this.dismissed)) this.dismissed.add(p.key)
    this.idleMic = new Set(s.micApps.flatMap((m) => callAppName(m.bundleId, s.runningApps) ?? []))
    if (this.meet) {
      const app = callAppName(this.meet.bundleId)
      if (app) this.idleMic.add(app)
    }
    const call = decide(s, now, new Set())
    this.idleCall = call?.app ? { app: call.app, at: now } : null
    if (this.waitForMicRelease && s.micKnown !== false && !this.idleMic.has(this.waitForMicRelease)) {
      this.calls.delete(this.waitForMicRelease)
      this.waitForMicRelease = undefined
    }
    for (const a of this.idleMic) { const c = this.calls.get(a); if (c) c.last = now }
    for (const [a, c] of this.calls) if (now - c.last >= NEW_CALL_MS) this.calls.delete(a)
    // a call app whose call is over (off the mic long enough) is a new call next time
    for (const k of [...this.dismissed]) {
      if (k.startsWith('meet:')) {
        const owner = callAppName(k.split(':')[1])
        if (!owner || this.calls.get(owner)?.key !== k || (this.meet && this.meet.room !== k.split(':')[2])) this.dismissed.delete(k)
        continue
      }
      const app = k.startsWith('app:') ? callAppName(k.slice(4)) : undefined
      if (app !== undefined && !this.idleMic.has(app ?? '') && !this.calls.has(app ?? '')) this.dismissed.delete(k)
    }
    const autoStart = this.d.autoStartOn?.() ? this.d.autoStart : undefined
    let p = this.d.ready && !this.d.ready() ? null : decide(s, now, this.dismissed, !!autoStart)
    // this call was offered already: under another key (its event ended) or after a moment off the mic. A different
    // calendar meeting that starts after that offer is the next meeting, though: it gets its own.
    const before = p && this.calls.get(p.app ?? p.key)
    const newRoom = p?.key.startsWith('meet:') && before?.key.startsWith('meet:') && p.key !== before.key
    if (p && before && !newRoom && this.shown !== p.key && !(p.event && p.key !== before.key && p.event.start > before.at)) p = null
    if (!p) {
      // a card stays up through a blip; it goes when its call is over
      if (this.shown && !(this.shownApp && this.calls.has(this.shownApp))) { this.shown = null; this.shownApp = null; this.d.hide() }
      return
    }
    if (this.shown === p.key && (!autoStart || this.triedAutoStart)) return
    this.shown = p.key
    this.triedAutoStart = !!autoStart
    this.shownApp = p.app ?? p.key
    this.calls.set(p.app ?? p.key, { last: now, key: p.key, at: now })
    if (autoStart) {
      try {
        const m = autoStart(p)
        if (m.state === 'recording') {
          this.automaticRecording = m.id
          this.wasRecording = true
          console.info(`CALL auto-start meeting=${m.id} app=${p.app}`)
          return
        }
      } catch (error) { console.warn('Could not automatically start the detected call', error) }
      // A finished calendar note requires its usual explicit Resume action.
    }
    console.info(`CALL offer app=${p.app} mic=${s.micApps.filter(m => callAppName(m.bundleId, s.runningApps) === p.app).map(m => m.bundleId).join(',')}`)
    this.d.offer(p)
  }

  private recording(m: Meeting, s: Signals, now: number) {
    const starting = this.rec?.id !== m.id
    // started by hand (no call app yet: New note, the agenda): the mic alone never stops it, only asks (a pre-join
    // screen lets go of the mic); its call window going away does. Join and record
    // starts with no app too, but it is a call: like a card start it stops once its call app was on the mic and has gone
    const byHand = starting ? !m.app && !this.joins.has(m.id) : this.rec!.byHand
    const recent = starting && this.idleCall && now - this.idleCall.at <= 6000 ? this.idleCall.app : null
    const observed = decide({ ...s, recording: false }, now, new Set())?.app ?? null
    if (!m.app && (observed || recent)) {
      m = this.d.bindApp(m.id, (observed || recent)!) ?? m
      if (m.app) console.info(`CALL bind meeting=${m.id} app=${m.app} via=${observed ? 'mic' : 'recent-mic'}`)
    } else if (starting) console.info(`CALL watch meeting=${m.id} app=${m.app ?? 'none'}`)
    if (starting) {
      this.rec = { id: m.id, lastMic: now, snoozeUntil: 0, seen: !!m.app && this.idleMic.has(m.app), stopped: false, byHand }
      this.idleCall = null; this.idleMic.clear()
      if (this.shown !== 'stop') this.shown = null
    }
    const r = this.rec!
    if (r.stopped) return
    const room = s.meet
    if (starting && this.meet && (now - this.meet.at >= 6000 || callAppName(this.meet.bundleId) !== m.app)) this.meet = undefined
    if (room?.state === 'active' && callAppName(room.bundleId) === m.app && !this.meet) this.meet = { ...room, at: now }
    const sameRoom = !!room && !!this.meet && room.bundleId === this.meet.bundleId && room.room === this.meet.room
    const onMic = !!m.app && s.micApps.some(a => callAppName(a.bundleId, s.runningApps) === m.app)
    // Arc's tab inventory can change when switching Spaces. Its mic corroborates a missing tab.
    const leftRoom = sameRoom && (room.state === 'ended' || (room.state === 'closed' && (m.app !== 'Arc' || (s.micKnown !== false && !onMic))))
    if (!leftRoom || this.lastMeetPoll === undefined || now - this.lastMeetPoll > 6500) this.leftMeetAt = undefined
    if (leftRoom) this.leftMeetAt ??= now
    this.lastMeetPoll = now
    const meetEnded = this.leftMeetAt !== undefined && now - this.leftMeetAt >= 4000
    if (onMic) r.seen = true
    // Without a bound call app there is no mic-loss evidence to ask about.
    const using = !m.app || onMic || s.micKnown === false
    if (using) r.lastMic = now
    const automatic = this.automaticRecording === m.id
    const silentMs = this.d.silentMs?.(automatic) ?? 0
    // A call window with people seen, then gone: the call ended, whatever the mic says (Zoom can keep it). That is no
    // pre-join screen letting go of the mic, so it ends a recording started by hand too.
    const win = m.app ? this.d.callWindow?.(m.id) ?? null : null
    const goneMs = win?.goneMs ?? 0
    const mic = s.micApps.filter((a) => callAppName(a.bundleId, s.runningApps) === m.app).map((a) => a.bundleId).join(',') || 'none'
    if (goneMs > 0 && (r.windowLogAt === undefined || now - r.windowLogAt >= 10_000)) {
      // what the mic did after the window went away, so the next call that does not end shows why
      r.windowLogAt = now
      console.info(`CALL window-gone meeting=${m.id} app=${m.app} window_ms=${goneMs} on_mic=${onMic} mic=${mic} silent_ms=${silentMs}`)
    } else if (goneMs === 0) r.windowLogAt = undefined
    // A verified meeting window disappearing AND its process releasing the mic is stronger than room noise.
    const zoomClosed = m.app === 'Zoom' && (win?.closedMs ?? 0) >= 30_000
    const byWindow = zoomClosed || windowGone({ goneMs, silentMs }) || (m.app === 'Zoom' && r.seen && goneMs >= 12_000 && !onMic && now - r.lastMic >= 4000)
    const roomUnknown = !room || !sameRoom
    const byMic = roomUnknown && (!r.byHand || !!this.meet) && callGone({ app: m.app, seen: r.seen, micIdleMs: now - r.lastMic, silentMs, graceMs: this.d.graceMs })
    if ((meetEnded || byWindow || byMic) && this.d.autoStop && this.d.autoStopOn?.()) {
      console.info(`CALL gone meeting=${m.id} app=${m.app} idle_ms=${now - r.lastMic} silent_ms=${silentMs} via=${meetEnded ? 'meet-room' : byMic ? 'mic' : 'window'} window_ms=${goneMs} mic=${mic}`)
      r.stopped = true
      r.releasedAtEnd = s.micKnown !== false && !onMic && (byMic || byWindow || meetEnded)
      if (this.shown === 'stop') { this.shown = null; this.d.hide() }
      this.d.autoStop(m, 'call-ended')
      return
    }
    if (automatic && silentMs >= AUTO_RECORD_IDLE_MS && this.d.autoStop) {
      r.stopped = true
      this.d.autoStop(m, 'idle')
      return
    }
    const over = meetEnded || byWindow || (!this.meet && ended(now - r.lastMic, silentMs))
    if (over && this.shown !== 'stop' && now >= r.snoozeUntil) {
      console.info(`CALL stop-card meeting=${m.id} app=${m.app ?? 'none'} reason=${meetEnded ? 'meet-room-ended' : byWindow ? 'window-gone-and-silent' : 'mic-idle-and-silent'} window_ms=${goneMs} idle_ms=${now - r.lastMic} silent_ms=${silentMs}`)
      this.shown = 'stop'; this.d.askStop(m)
    }
    else if (!over && this.shown === 'stop') { this.shown = null; this.d.hide() }
  }
}
