import { peopleDirectory } from './peopleDirectory'
import { normalizedTitle } from './meetingPeople'
import { searchPersonKey } from '../shared/searchPeople'
import type { PeopleDirectory, PrepMeeting } from '../shared/types'
import type { Meeting, Store } from './store'
import type { Item } from './library/retrieve'
import { screenExcerpt } from './library/chunks'

export const canPrep = (m: Meeting) => m.state === 'prepared' && m.trashedAt == null && !!(m.eventId || m.attendees.length)

export function meetingHistory(store: Pick<Store, 'db' | 'ownEmails'>, target: Meeting, now = Date.now(), snapshot?: PeopleDirectory): PrepMeeting[] {
  if (!canPrep(target)) return []
  const directory = snapshot ?? peopleDirectory(store, [], now)
  const targetKey = 'note:' + target.id
  const cutoff = Math.min(target.eventStartedAt ?? target.startedAt, now)
  const evidence = store.db.prepare(`SELECT 1 WHERE EXISTS(SELECT 1 FROM notes WHERE meeting_id=? AND
    (trim(mine)<>'' OR trim(enhanced)<>'')) OR EXISTS(SELECT 1 FROM segments WHERE meeting_id=? AND hidden=0 AND trim(text)<>'')
    OR EXISTS(SELECT 1 FROM coast_screen_text WHERE meeting_id=? AND trim(text)<>'')`)
  const history = new Map<string, PrepMeeting>()
  for (const p of directory.people) {
    if (!p.upcoming.includes(targetKey) && !p.previous.some(m => m.key === targetKey)) continue
    const key = searchPersonKey(p)
    const guest = target.attendees.find(g => searchPersonKey(g) === key || (!g.email && normalizedTitle(g.name) === normalizedTitle(p.name)))
    for (const { key: itemKey, match } of p.previous) {
      const item = directory.meetings[itemKey], id = item.noteId
      if (!id || !item.finished || id === target.id || item.at >= cutoff) continue
      const existing = history.get(id)
      if (existing) { existing.people.push(guest ? searchPersonKey(guest) : key); continue }
      if (!item.preview && !evidence.get(id, id, id)) continue
      history.set(id, { id, title: item.title, startedAt: item.at, preview: item.preview ?? '', people:[guest ? searchPersonKey(guest) : key], match })
    }
  }
  return [...history.values()].sort((a,b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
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
