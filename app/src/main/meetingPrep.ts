import { emailName, ownAddress } from '../shared/people'
import { searchPersonKey } from '../shared/searchPeople'
import type { PrepMeeting } from '../shared/types'
import { previewOf, type Meeting, type Person, type Store } from './store'
import type { Item } from './library/retrieve'
import { screenExcerpt } from './library/chunks'

const normalized = (s: string) => (s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')
const display = (p: Person) => p.name && !p.name.includes('@') ? p.name : emailName(p.email || p.name)
export const canPrep = (m: Meeting) => m.state === 'prepared' && m.trashedAt == null && !!(m.eventId || m.attendees.length)

/** Address matches can cross meeting titles. A note with no guests needs a matching title that identifies an invitee. */
export function meetingHistory(store: Pick<Store, 'db' | 'ownEmails'>, target: Meeting, now = Date.now()): PrepMeeting[] {
  if (!canPrep(target)) return []
  const own = new Set([...store.ownEmails(), target.ownEmail].map(ownAddress).filter(Boolean))
  const guests = target.attendees.filter(p => !p.email || !own.has(ownAddress(p.email)))
  if (!guests.length) return []

  const owners = new Map<string, Set<string>>()
  for (const r of store.db.prepare('SELECT email, display_name, seen_names FROM people').all()) {
    const email = String(r.email)
    const names: string[] = [emailName(email), ...JSON.parse(String(r.seen_names)), String(r.display_name ?? '')]
    for (const s of names.filter(n => n && !n.includes('@'))) {
      const name = normalized(s)
      for (const key of [name, name.split(' ')[0]]) {
        const ids = owners.get(key) ?? new Set<string>()
        ids.add(email); owners.set(key, ids)
      }
    }
  }
  const names = new Set([target.title, target.eventTitle || ''].map(normalized).filter(Boolean))
  const cutoff = Math.min(target.eventStartedAt ?? target.startedAt, now)
  const rows = store.db.prepare(`SELECT m.id, m.title, m.event_title, m.started_at, m.attendees,
      substr(n.enhanced,1,700) AS summary, substr(n.mine,1,700) AS mine
    FROM meetings m LEFT JOIN notes n ON n.meeting_id=m.id
    WHERE m.id<>? AND m.trashed_at IS NULL AND m.state IN ('stopped','done') AND m.started_at<?
      AND (length(trim(coalesce(n.enhanced,'')))>0 OR length(trim(coalesce(n.mine,'')))>0
        OR EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id=m.id AND s.hidden=0 AND trim(s.text)<>'')
        OR EXISTS (SELECT 1 FROM coast_screen_text s WHERE s.meeting_id=m.id AND trim(s.text)<>''))
    ORDER BY m.started_at DESC,m.id`).all(target.id, cutoff)
  const history: PrepMeeting[] = []
  for (const r of rows) {
    const attendees = (JSON.parse(String(r.attendees)) as Person[]).filter(p => !p.email || !own.has(ownAddress(p.email)))
    const titles = [String(r.title), String(r.event_title ?? '')].map(normalized)
    const sameTitle = titles.find(title => names.has(title) && title.includes(' '))
    const people = guests.filter(p => {
      const email = ownAddress(p.email), name = normalized(display(p))
      if (attendees.length) return attendees.some(a => {
        const other = ownAddress(a.email)
        if (email && other) return email === other
        return name.includes(' ') && name === normalized(display(a)) && (owners.get(name)?.size ?? 0) <= 1
      })
      if (!sameTitle || !name) return false
      const first = name.split(' ')[0]
      return [name, first].some(key => key.length >= 3 && (owners.get(key)?.size ?? 0) <= 1 && ` ${sameTitle} `.includes(` ${key} `))
    }).map(searchPersonKey)
    if (people.length) history.push({ id: String(r.id), title: String(r.title), startedAt: Number(r.started_at),
      preview: previewOf(r.summary == null ? null : String(r.summary), String(r.mine ?? '')), people, match: attendees.length ? 'attendee' : 'title' })
  }
  return history
}

const evidenceText = (s: string) => s.length > 5200 ? s.slice(0, 3100) + '\n…\n' + s.slice(-2000) : s

/** Keep the latest agreements alongside the start of long notes, leaving room for several calls. */
export function prepItems(store: Pick<Store, 'notes' | 'segments' | 'screenTexts'>, target: Meeting, history: PrepMeeting[], question: string): Item[] {
  const items: Item[] = []
  const mine = store.notes(target.id).mine.trim()
  if (mine) items.push({ meetingId: target.id, title: target.title, startedAt: target.eventStartedAt ?? target.startedAt, atMs: null, prepEvidence: 'agenda', text: evidenceText(mine) })
  for (const m of history.slice(0, 6)) {
    const base = { meetingId: m.id, title: m.title, startedAt: m.startedAt, prepEvidence: m.match }
    const n = store.notes(m.id)
    const summary = n.enhanced?.trim()
    const notes = [...new Set([summary, n.mine.trim()].filter(Boolean))].join('\n\n')
    if (notes) items.push({ ...base, atMs: null, text: evidenceText(notes) })
    else {
      const lines = store.segments(m.id, { last: 12 }).filter(l => l.text.trim())
      if (lines.length) items.push({ ...base, atMs: lines[0].startMs, text: evidenceText(lines.map(l => `${l.track === 'me' ? 'You' : l.speaker || 'Them'}: ${l.text}`).join('\n')),
        transcriptRange: { startMs: lines[0].startMs, endMs: lines[lines.length - 1].endMs } })
    }
    if (!items.some(i => i.meetingId === m.id) || /\b(screen|screenshot|slide|demo)s?\b/i.test(question)) {
      const screen = store.screenTexts(m.id).filter(s => s.text.trim()).at(-1)
      if (screen) items.push({ ...base, atMs: null, screenAtMs: Math.max(0, screen.capturedAt - m.startedAt), text: screenExcerpt(screen.text, question.toLowerCase().split(/\s+/)).slice(0, 5200) })
    }
  }
  return items
}
