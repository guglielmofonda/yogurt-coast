import { createHash } from 'node:crypto'
import { ownAddress, resolvedPersonName } from '../shared/people'
import { searchPersonKey } from '../shared/searchPeople'
import type { PeopleDirectory, Person, PersonMeeting, PersonRecord } from '../shared/types'
import { eventIds, type CalEvent } from './calendar'
import { displayName, nameOwners, namedInTitle, normalizedTitle } from './meetingPeople'
import { resolvePeople } from './people'
import { previewOf, type Store } from './store'

const minutes = 60_000
export function peopleCalendarRange(now: number) {
  const from = new Date(now), to = new Date(now)
  from.setDate(from.getDate() - 90); from.setHours(0, 0, 0, 0)
  to.setDate(to.getDate() + 15); to.setHours(0, 0, 0, 0)
  return { from: from.getTime(), to: to.getTime() }
}

function append<K,V>(map: Map<K,V[]>, key: K, value: V) {
  const values = map.get(key)
  if (values) values.push(value)
  else map.set(key, [value])
}

/** A read-only view. Calendar matches belong to the directory and never change a saved attendee list. */
export function peopleDirectory(store: Pick<Store, 'db' | 'ownEmails'>, calendar: CalEvent[], now: number, calendarIncomplete = false): PeopleDirectory {
  const { from, to } = peopleCalendarRange(now)
  const events = calendar.filter(e => !e.declined && e.end > from && e.start < to)
  const rows = store.db.prepare(`SELECT m.id,m.title,m.state,m.source,m.started_at,m.event_id,m.event_title,m.event_started_at,
    m.keep_attendees,m.own_email,m.attendees
    FROM meetings m WHERE m.trashed_at IS NULL ORDER BY m.started_at DESC, m.id`).all()
  const notes = rows.map(r => ({ id: String(r.id), title: String(r.title), eventTitle: String(r.event_title ?? ''), at: Number(r.started_at),
    eventAt: r.event_started_at == null ? null : Number(r.event_started_at), eventId: r.event_id == null ? null : String(r.event_id),
    guests: JSON.parse(String(r.attendees)) as Person[], finished: r.state === 'done' || r.state === 'stopped', prepared: r.state === 'prepared', imported: r.source === 'import',
    keep: !!r.keep_attendees }))
  const excerpt = store.db.prepare('SELECT substr(mine,1,480) AS mine,substr(enhanced,1,480) AS summary FROM notes WHERE meeting_id=?')
  const own = new Set([...store.ownEmails(), ...rows.map(r => r.own_email), ...events.map(e => e.ownEmail)].map(ownAddress).filter(Boolean))
  const guests = [...notes.flatMap(n => n.guests), ...events.flatMap(e => e.attendees)]
    .filter(p => (p.name.trim() || p.email?.trim()) && !own.has(ownAddress(p.email)))
  const owners = nameOwners(store.db, guests)
  const seen = new Map<string, string[]>()
  for (const p of guests) if (p.email?.trim()) append(seen, p.email.trim().toLowerCase(), p.name)
  const resolved = resolvePeople(store.db, Array.from(seen, ([email, names]) => ({ email, name: resolvedPersonName(email, null, names) })))
  const addresses = new Map(resolved.map(p => [p.email!, p]))
  const canonical = (p: Person): Person => {
    const name = normalizedTitle(displayName(p))
    if (p.email?.trim()) return addresses.get(p.email.trim().toLowerCase()) ?? p
    const emails = name.includes(' ') ? owners.get(name) : undefined
    if (emails?.size === 1) return addresses.get([...emails][0]) ?? p
    return p
  }
  const external = (list: Person[]) => {
    const unique = new Map<string, Person>()
    for (const p of list) if ((p.name.trim() || p.email?.trim()) && !own.has(ownAddress(p.email))) {
      const person = canonical(p)
      if (!own.has(ownAddress(person.email))) unique.set(searchPersonKey(person), person)
    }
    return [...unique.values()]
  }
  const byId = new Map<string, CalEvent[]>(), byTitle = new Map<string, CalEvent[]>()
  const recurring = new Map<string, Map<string, Person>>()
  const indexTitle = (title: string, guests: Person[]) => {
    const key = normalizedTitle(title)
    for (const p of external(guests)) if (namedInTitle(p, key, owners)) {
      const people = recurring.get(key) ?? new Map<string, Person>()
      people.set(searchPersonKey(p), p)
      recurring.set(key, people)
    }
  }
  for (const event of events) {
    for (const id of eventIds(event)) append(byId, id, event)
    append(byTitle, normalizedTitle(event.title), event)
    indexTitle(event.title, event.attendees)
  }
  for (const n of notes) {
    indexTitle(n.title, n.guests)
    if (n.eventTitle) indexTitle(n.eventTitle, n.guests)
  }

  const people = new Map<string, PersonRecord>(), meetings: PeopleDirectory['meetings'] = {}
  const add = (key: string, item: PersonMeeting, participants: Person[], upcoming: boolean, match: 'attendee' | 'calendar' | 'title') => {
    for (const p of external(participants)) {
      const identity = searchPersonKey(p)
      let person = people.get(identity)
      if (!person) {
        person = { ...p, id: createHash('sha256').update(identity).digest('hex'), previous: [], upcoming: [] }
        people.set(identity, person)
      }
      meetings[key] = item
      if (upcoming) person.upcoming.push(key)
      else person.previous.push({ key, match })
    }
  }
  const linked = new Set<CalEvent>()
  for (const n of notes) {
    const title = normalizedTitle(n.title)
    const matches = n.eventId ? (byId.get(n.eventId) ?? []).filter(e =>
      n.eventAt != null ? e.start === n.eventAt : Math.abs(e.start - n.at) <= 2 * 60 * minutes) : []
    const event = matches.length === 1 ? matches[0] : undefined
    if (event) linked.add(event)
    let participants = n.guests, match: 'attendee' | 'calendar' | 'title' = 'attendee'
    if (!participants.length && event && !n.keep) { participants = event.attendees; match = 'calendar' }
    if (!participants.length && !n.eventId && n.finished) {
      // Exports timestamp note creation. Require one plausible occurrence with the exact title.
      const candidates = (n.imported ? byTitle.get(title) ?? [] : []).filter(e => e.start <= now && n.at >= e.start - 15 * minutes && n.at <= Math.min(e.end, e.start + 2 * 60 * minutes) + 15 * minutes)
      if (candidates.length === 1 && external(candidates[0].attendees).length) {
        participants = candidates[0].attendees
        match = 'calendar'
      } else if (candidates.length <= 1) {
        participants = [...(recurring.get(title)?.values() ?? [])]
        match = 'title'
      }
    }
    if (!participants.length) continue
    const text = excerpt.get(n.id)
    const preview = text ? previewOf(String(text.summary ?? ''), String(text.mine ?? '')) : ''
    const at = n.prepared ? event?.start ?? n.eventAt ?? n.at : n.at
    add('note:' + n.id, { title: n.title, noteId: n.id, at, preview, finished: n.finished }, participants, n.prepared && (event ? event.end > now : at >= now), match)
  }
  for (const event of events) if (event.end > now && !linked.has(event)) {
    const key = `event:${event.id}:${event.start}`
    add(key, { title: event.title, at: event.start, eventId: event.id }, event.attendees, true, 'calendar')
  }
  for (const person of people.values()) {
    person.upcoming.sort((a,b) => meetings[a].at - meetings[b].at || a.localeCompare(b))
    person.previous.sort((a,b) => meetings[b.key].at - meetings[a.key].at || a.key.localeCompare(b.key))
  }
  const ranked = [...people.values()].sort((a,b) => (meetings[a.upcoming[0]]?.at ?? Infinity) - (meetings[b.upcoming[0]]?.at ?? Infinity)
    || (meetings[b.previous[0]?.key]?.at ?? 0) - (meetings[a.previous[0]?.key]?.at ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return { people: ranked, meetings, calendarIncomplete }
}
