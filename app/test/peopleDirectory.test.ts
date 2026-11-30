import { afterEach, expect, it } from 'vitest'
import { openStore, type Meeting, type Person } from '../src/main/store'
import { peopleCalendarRange, peopleDirectory } from '../src/main/peopleDirectory'
import { meetingHistory } from '../src/main/meetingPrep'
import type { CalEvent } from '../src/main/calendar'

const now = new Date(2026, 9, 7, 12).getTime(), day = 86_400_000
const maya = { name: 'Maya Lane', email: 'maya.lane@example.test' }
const host = { name: 'Jules Gray', email: 'jules@example.test' }
const event = (id: string, title: string, start: number, attendees: Person[]): CalEvent =>
  ({ id, title, start, end: start + 30 * 60_000, attendees, url: null, ownEmail: host.email })
const store = () => { const db = openStore(':memory:'); close.push(()=>db.close()); return db }
const close: Array<() => void> = []
afterEach(() => close.splice(0).forEach(f => f()))
const note = (title: string, at: number, attendees: Person[], patch: Partial<Meeting> = {}) =>
  ({ title, startedAt:at, endedAt:at + 60_000, attendees, eventId:null, app:null, state:'done' as const, ...patch })

it('connects direct, calendar and recurring-title notes to one profile and the same prep brief, with no writes', () => {
  const s = store()
  const direct = s.createMeeting(note('A saved note',now - 16 * day,[maya,host]))
  const matched = s.createMeeting(note('Paper proof review',now - 4 * day + 45_000,[],{source:'import',keepAttendees:true}))
  const legacy = s.createMeeting(note('Maya - Jules',now - 120 * day,[],{source:'import',keepAttendees:true}))
  const target = s.createMeeting(note('Maya – Jules',now + day,[maya],{state:'prepared',eventId:'calendar-alias',eventStartedAt:now + day}))
  for (const m of [direct,matched,legacy]) s.setNotes(m.id,{mine:'Discuss the sample.'})
  const calendar = [
    event('paper','Paper proof review',now - 4 * day,[maya,host]),
    {...event('next','Maya – Jules',now + day,[maya,host]),aliases:['calendar-alias']},
    event('distant','Outside the window',now + 20 * day,[{name:'Outside',email:null}]),
    {...event('declined','Declined',now + day,[{name:'Declined',email:null}]),declined:true},
  ]
  const changed = s.db.prepare('SELECT total_changes() AS n').get()!.n
  const data = peopleDirectory(s,calendar,now)
  expect(data.people).toHaveLength(1)
  const [p] = data.people
  expect(p.id).toMatch(/^[a-f0-9]{64}$/)
  expect(p.upcoming).toEqual(['note:' + target.id])
  expect(p.previous.map(m=>[data.meetings[m.key].noteId,m.match])).toEqual([[matched.id,'calendar'],[direct.id,'attendee'],[legacy.id,'title']])
  expect(meetingHistory(s,target,now,data).map(m=>[m.id,m.match])).toEqual([[matched.id,'calendar'],[direct.id,'attendee'],[legacy.id,'title']])
  expect(s.db.prepare('SELECT total_changes() AS n').get()!.n).toBe(changed)
  expect(s.meeting(matched.id)?.attendees).toEqual([])
})

it('keeps people with the same name apart, excludes trash, and declines ambiguous calendar joins', () => {
  const s = store()
  const second = { name: maya.name, email: 'other@example.test' }
  const old = s.createMeeting(note('Maya - Jules',now - 4 * day,[],{source:'import'}))
  const shared = s.createMeeting(note('Review',now - day,[],{source:'import'}))
  const trashed = s.createMeeting(note('Trash',now - day,[{name:'Only in trash',email:null}]))
  s.db.prepare('UPDATE meetings SET trashed_at=? WHERE id=?').run(now,trashed.id)
  const calendar = [event('one','Maya - Jules',now + day,[maya]),event('two','Maya - Jules',now + day*2,[second]),
    event('a','Review',now-day,[maya]),event('b','Review',now-day,[second])]
  const { people,meetings } = peopleDirectory(s,calendar,now)
  expect(people.map(p=>p.email)).toEqual([maya.email,second.email])
  expect(new Set(people.map(p=>p.id)).size).toBe(2)
  expect(people.every(p=>!p.previous.length)).toBe(true)
  for (const m of [old,shared,trashed]) expect(meetings['note:'+m.id]).toBeUndefined()
  expect(peopleDirectory(s,[],now).people).toEqual([])
  expect(peopleCalendarRange(now).from).toBeLessThan(now - 89 * day)
})

it('keeps a saved attendee edit and shows note history when calendars cannot be read', () => {
  const s = store()
  const p = {name:'Ren Lee',email:null}
  const next = s.createMeeting(note('Edited invite',now+day,[p],{state:'prepared',eventId:'edited',eventStartedAt:now+day,keepAttendees:true}))
  const past = s.createMeeting(note('First call',now-day,[p]))
  const selected = peopleDirectory(s,[event('edited','Edited invite',now+day,[maya])],now)
  expect(selected.people.map(person=>person.name)).toEqual([p.name])
  expect(selected.people[0].upcoming).toEqual(['note:'+next.id])
  const offline = peopleDirectory(s,[],now,true)
  expect(offline.calendarIncomplete).toBe(true)
  expect(offline.people[0].previous).toEqual([{key:'note:'+past.id,match:'attendee'}])
})
