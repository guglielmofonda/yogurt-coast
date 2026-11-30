import { afterEach, expect, it } from 'vitest'
import { Store, type Meeting } from '../src/main/store'
import { parseEvents } from '../src/main/calendar'

const dbs: Store[] = []
function fresh() { const store = new Store(':memory:'); dbs.push(store); return store }
afterEach(() => { for (const s of dbs.splice(0)) s.close() })
const base = { startedAt: 1, endedAt: 2, state: 'done' as const, app: null, attendees: [], eventId: null }
const add = (s: Store, title: string, values: Partial<Meeting> = {}) => s.createMeeting({ ...base, title, ...values })
it('files old and new occurrences by series, even when a title changes, without matching a namesake', () => {
  const s = fresh(), series = 'c'.repeat(64), folder = s.createFolder('Team')
  const first = add(s, 'Weekly', { eventSeriesKey: series }), other = add(s, 'Weekly', { eventSeriesKey: 'a'.repeat(64) })
  expect(s.automations.create({ kind: 'series', value: series }, 'Weekly', { kind: 'folder', value: folder.id })).toBe(true)
  const next = add(s, 'Special edition', { eventSeriesKey: series })
  expect(s.foldersOf(first.id)[0].id).toBe(folder.id)
  expect(s.foldersOf(next.id)[0].id).toBe(folder.id)
  expect(s.foldersOf(other.id)).toEqual([])
  s.removeFromFolder(folder.id, first.id)
  s.updateMeeting(first.id, { title: 'Updated occurrence' })
  expect(s.foldersOf(first.id)).toEqual([])
})
it('tags an exact title across imports, skips trash, supports pause and catches up on re-enable', () => {
  const s = fresh(), rule = { kind: 'title' as const, value: 'Weekly Review' }, tag = { kind: 'tag' as const, value: 'Quarterly planning' }
  const first = add(s, 'WEEKLY   REVIEW'), other = add(s, 'Weekly Review rehearsal'), trash = add(s, 'Weekly Review')
  s.db.prepare('UPDATE meetings SET trashed_at=3 WHERE id=?').run(trash.id)
  expect(s.automations.create(rule, rule.value, tag)).toBe(true)
  const id = s.automations.list()[0].id
  expect(s.meeting(first.id)?.tags).toEqual([tag.value])
  expect(s.automations.tags(other.id)).toEqual([])
  expect(s.automations.tags(trash.id)).toEqual([])
  expect(s.search('Quarterly planning', 5).map(hit => hit.meetingId)).toContain(first.id)
  expect(s.automations.create(rule, rule.value, tag)).toBe(false)
  s.automations.enable(id, false)
  const paused = add(s, 'Weekly Review')
  expect(s.automations.tags(paused.id)).toEqual([])
  s.automations.enable(id, true)
  s.restoreMeeting(trash.id)
  expect(s.automations.tags(trash.id)).toEqual([tag.value])
  expect(s.automations.tags(paused.id)).toEqual([tag.value])
  s.automations.remove(id)
  expect(s.automations.tags(paused.id)).toEqual([tag.value])
  expect(s.automations.tags(add(s, 'Weekly Review').id)).toEqual([])
})
it('uses provider series identity across occurrences and never infers a series from just its title', () => {
  const e = { id: 'occurrence1', title: 'Check in', start: '2026-03-04T10:00:00Z', end: '2026-03-04T11:00:00Z', seriesId: 'uid1' }
  const [a] = parseEvents([e]), [b] = parseEvents([{ ...e, id: 'occurrence2', title: 'Special' }])
  expect(a.seriesKey).toMatch(/^[a-f0-9]{64}$/)
  expect(a.seriesKey).toBe(b.seriesKey)
  expect(parseEvents([{ ...e, seriesId: undefined }])[0].seriesKey).toBeUndefined()
})
