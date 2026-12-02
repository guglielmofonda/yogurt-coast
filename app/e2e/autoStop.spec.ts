import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const zoom = { bundleId: 'us.zoom.xos', name: 'zoom.us' }

async function launch(o: { settings?: object; env?: Record<string, string> } = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  if (o.settings) writeFileSync(join(userData, 'settings.json'), JSON.stringify(o.settings))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...o.env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
type Reading = { meet?: { bundleId: string; room: string; state: 'active' | 'ended' | 'closed' | 'open' | 'lobby' }; micApps: { bundleId: string; name: string }[]; events: unknown[]; runningApps?: string[] }
const fake = <T = unknown>(app: ElectronApplication, fn: string, arg?: unknown) =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const signals = (app: ElectronApplication, r: Reading) => fake(app, 'signals', r)
const advance = (app: ElectronApplication, ms: number) => fake(app, 'advance', ms)
const notice = (app: ElectronApplication) => fake<{ title: string; body: string } | null>(app, 'notice')
const cards = (app: ElectronApplication) => app.windows().filter((w) => !w.isClosed() && w.url().includes('#prompt')).length
const windowOf = async (app: ElectronApplication, hash: string): Promise<Page> => {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => !p.isClosed() && p.url().endsWith(hash))
    if (w) return w
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no ${hash} window`)
}
const card = (app: ElectronApplication) => windowOf(app, '#prompt')
const event = () => {
  const start = Date.now() - 60_000
  return { id: 'ev1', title: 'Design review', start, end: start + 30 * 60_000, attendees: [], url: 'https://zoom.us/j/1' }
}

test('opted-in calls record in the background and save after seven continuous quiet minutes', async () => {
  const { app, page, userData } = await launch({ env: { YOGURT_BACKGROUND: '1' } })
  try {
    await openFromCorner(page, 'settings-open')
    const toggle = page.getByRole('switch', { name: 'Automatically record calls' })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).autoStartCalls).toBe(true)
    const visibleBefore = await fake<{ presented: number }>(app, 'main')
    const review = event()
    const widget = () => page.evaluate(() => window.yogurt.widget.state())
    await signals(app, { micApps: [], events: [review] })
    expect((await widget())?.kind).not.toBe('recording')
    await signals(app, { micApps: [zoom], events: [review] })
    const started = await widget()
    expect(started).toMatchObject({ kind: 'recording', title: review.title })
    const id = started!.meetingId
    const note = () => page.evaluate(id => window.yogurt.meetings.get(id), id)
    await expect(page.getByTestId('settings')).toBeVisible()
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(visibleBefore.presented)
    expect(cards(app)).toBe(0)
    await fake(app, 'silence', 419_999)
    // A brief headset change during the call must not end it.
    await signals(app, { micApps: [], events: [] })
    await advance(app, 2_000)
    expect((await note())?.state).toBe('recording')
    expect(cards(app)).toBe(0)
    await fake(app, 'silence', 0)
    await signals(app, { micApps: [zoom], events: [review] })
    await fake(app, 'silence', 419_999)
    expect((await note())?.state).toBe('recording')
    await fake(app, 'silence', 420_000)
    await expect.poll(async () => (await note())?.state).toMatch(/^(stopped|done)$/)
    expect(await notice(app)).toMatchObject({ title: 'Recording stopped after 7 quiet minutes.' })
    await signals(app, { micApps: [zoom], events: [] })
    expect((await widget())?.kind).not.toBe('recording')
    expect(cards(app)).toBe(0)
    // A different call is eligible once Zoom has been off the mic.
    await signals(app, { micApps: [], events: [] })
    await advance(app, 121_000)
    await fake(app, 'silence', 0)
    await signals(app, { micApps: [zoom], events: [] })
    const second = await widget()
    expect(second).toMatchObject({ kind: 'recording', title: 'Zoom call' })
    expect(second!.meetingId).not.toBe(id)
    // Stopping immediately wins even before the first recording poll.
    await page.evaluate(id => window.yogurt.meetings.stop(id), second!.meetingId)
    await expect.poll(async () => (await widget())?.kind).not.toBe('recording')
    await signals(app, { micApps: [zoom], events: [] })
    expect((await widget())?.kind).not.toBe('recording')
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await signals(app, { micApps: [], events: [] }); await advance(app, 121_000)
    await signals(app, { micApps: [zoom], events: [] })
    await expect((await card(app)).getByTestId('prompt-take-notes')).toBeVisible()
  } finally { await app.close() }
})

test('opting in leaves a meeting started by hand under its existing stop controls', async () => {
  const { app, page } = await launch({ settings: { autoStartCalls: true, stopWhenCallEnds: false } })
  try {
    await fake(app, 'trayClick', 'new')
    await fake(app, 'silence', 420_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})
/** a Zoom call starts and Take notes is pressed */
async function callAndRecord(app: ElectronApplication, page: Page) {
  await signals(app, { micApps: [zoom], events: [event()] })
  await (await card(app)).getByTestId('prompt-take-notes').click()
  await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
}

test('the quiet call ends: after the grace the recording stops by itself, with no question, and says so', async () => {
  const { app, page } = await launch({ env: { YOGURT_BACKGROUND: '1' } })
  try {
    await callAndRecord(app, page)
    await fake(app, 'silence', 60_000)
    await signals(app, { micApps: [], events: [event()] })
    // Already quiet for a minute; the app grace is still 4 s (CALL_GONE_MS).
    await advance(app, 3_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await advance(app, 1_500)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
    // nothing asked
    expect(cards(app)).toBe(0)
    // the window is away in test runs: the notification says it, and clicking it opens the note to resume
    await expect.poll(() => notice(app)).toEqual({ title: 'Recording stopped when the call ended.', body: 'Design review' })
    await expect.poll(async () => (await fake<{ view: { kind: string; callEnded?: boolean } | null }>(app, 'widget')).view).toMatchObject({ kind: 'captured', callEnded: true })
    // Automatic stops use the existing system notice, never a finished recorder or a second notice.
    await expect.poll(() => fake(app, 'widget')).toMatchObject({ visible: false, bounds: null, notice: null })
    await fake(app, 'noticeClick')
    await expect(page.getByTestId('note-resume')).toBeVisible()
  } finally { await app.close() }
})

test('a blip shorter than the grace does nothing', async () => {
  const { app, page } = await launch()
  try {
    await callAndRecord(app, page)
    await fake(app, 'silence', 60_000)
    await signals(app, { micApps: [], events: [event()] })
    await advance(app, 2_000)
    await signals(app, { micApps: [zoom], events: [event()] })
    await advance(app, 6_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(cards(app)).toBe(0)
  } finally { await app.close() }
})

test('the grace can be shortened in fake mode', async () => {
  const { app, page } = await launch({ env: { YOGURT_FAKE_CALL_GONE_MS: '1000' } })
  try {
    await callAndRecord(app, page)
    await fake(app, 'silence', 60_000)
    await signals(app, { micApps: [], events: [event()] })
    await advance(app, 1_500)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
  } finally { await app.close() }
})

test('switched off in Settings: it asks as before', async () => {
  const { app, page, userData } = await launch()
  try {
    await openFromCorner(page, 'settings-open')
    const toggle = page.getByTestId('autostop-toggle')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect.poll(() => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).stopWhenCallEnds).toBe(false)
    await callAndRecord(app, page)
    await fake(app, 'silence', 60_000)
    await signals(app, { micApps: [], events: [event()] })
    await advance(app, 31_000)
    await expect((await card(app)).getByTestId('prompt-heading')).toHaveText('Stop recording?')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})

test('a recording started by hand with no call is never stopped by itself', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'trayClick', 'new')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await signals(app, { micApps: [], events: [] })
    await advance(app, 60_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(cards(app)).toBe(0)
  } finally { await app.close() }
})


for (const call of [
  { name: 'Zoom', bundleId: 'us.zoom.CptHost', owner: 'us.zoom.xos' },
  { name: 'FaceTime', bundleId: 'com.apple.avconferenced', owner: 'com.apple.FaceTime' },
]) test(`an agenda recording binds ${call.name} when it arrives later, and is never stopped by itself when its mic goes away`, async () => {
  const { app, page, userData } = await launch()
  try {
    const now = await page.evaluate(() => { const day = new Date(); day.setHours(12, 0, 0, 0); return +day })
    await page.clock.setFixedTime(now)
    await app.evaluate(async (_e, at) => {
      await (globalThis as unknown as { __fake__: { advance(ms: number): Promise<void> } }).__fake__.advance(at - Date.now())
    }, now)
    const e = { ...event(), start: now - 60000, end: now + 1800000 }
    await fake(app, 'calendarEvents', [{ ...e, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString() }])
    await signals(app, { micApps: [], events: [e] })
    await page.reload()
    await expect(page.getByTestId('new-note')).toHaveText(`Take notes · ${e.title}`)
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = await page.evaluate(() => window.yogurt.nav.current().then(route => route.slice('/note/'.length)))
    const bound = () => page.evaluate(id => window.yogurt.meetings.get(id).then(m => m?.app), id)
    expect(await bound()).toBeNull()
    await advance(app, 10000)
    // Core Audio can report the audio helper instead of its owning app.
    await signals(app, { micApps: [{ bundleId: call.bundleId, name: 'Audio helper' }], events: [e], runningApps: [call.owner] })
    await expect.poll(bound).toBe(call.name)
    await signals(app, { micApps: [], events: [e] })
    // started by hand: a browser's pre-join screen letting go of the mic stopped one mid-meeting, so it keeps going
    await advance(app, 10_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const logs = () => readFileSync(join(userData, 'logs/main.log'), 'utf8')
    await expect.poll(logs).toContain(`CALL bind meeting=${id} app=${call.name} via=mic`)
    expect(logs()).not.toContain(`CALL gone meeting=${id}`)
  } finally { await app.close() }
})


test('FaceTime audio/video and handed-off calls offer a card for the shared mic daemon only with FaceTime running', async () => {
  const { app, page, userData } = await launch()
  try {
    const micApps = [{ bundleId: 'com.apple.avconferenced', name: 'avconferenced' }]
    await signals(app, { micApps, events: [], runningApps: [] })
    expect(cards(app)).toBe(0)
    await signals(app, { micApps, events: [], runningApps: ['com.apple.FaceTime'] })
    await (await card(app)).getByTestId('prompt-take-notes').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = await page.evaluate(() => window.yogurt.nav.current().then(route => route.slice('/note/'.length)))
    expect(await page.evaluate(id => window.yogurt.meetings.get(id).then(m => m?.app), id)).toBe('FaceTime')
    await signals(app, { micApps, events: [], runningApps: ['com.apple.FaceTime'] })
    await fake(app, 'silence', 60_000)
    await signals(app, { micApps: [], events: [], runningApps: ['com.apple.FaceTime'] })
    await advance(app, 11000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
    const logs = readFileSync(join(userData, 'logs/main.log'), 'utf8')
    expect(logs).toContain('CALL offer app=FaceTime mic=com.apple.avconferenced')
    expect(logs).toContain(`CALL gone meeting=${id} app=FaceTime idle_ms=`)
  } finally { await app.close() }
})


test('speech keeps recording after the app leaves the mic; only confirmed silence lets it stop', async () => {
  const { app, page } = await launch()
  try {
    await callAndRecord(app, page)
    await fake(app, 'silence', 0)
    await signals(app, { micApps: [], events: [] })
    await advance(app, 10 * 60_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(cards(app)).toBe(0)
    await fake(app, 'silence', 59_999)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await fake(app, 'silence', 60_000)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
  } finally { await app.close() }
})

for (const manual of [false, true]) {
  test(`Meet in Arc can be identified without a mic owner and saved after leaving (manual=${manual})`, async () => {
    const { app, page } = await launch({ settings: { autoStartCalls: !manual, stopWhenCallEnds: true } })
    try {
      const room = { bundleId: 'company.thebrowser.Browser', room: 'abc-defg-hij' }
      const observe = (state: NonNullable<Reading['meet']>['state']) => signals(app, { micApps: [], events: [], meet: { ...room, state } })
      const widget = () => page.evaluate(() => window.yogurt.widget.state())
      await observe('lobby'); expect((await widget())?.kind).not.toBe('recording')
      if (manual) await fake(app, 'trayClick', 'new')
      await observe('active'); await advance(app, 2000)
      const recording = await widget()
      expect(recording?.kind).toBe('recording')
      const note = () => page.evaluate(id => window.yogurt.meetings.get(id), recording!.meetingId)
      expect((await note())?.app).toBe('Arc')
      await fake(app, 'silence', 0)
      await observe('open'); await advance(app, 75_000)
      expect((await note())?.state).toBe('recording')
      // Missing and other-room observations cannot supply a hang-up for our room.
      await signals(app, { micApps: [], events: [] })
      await signals(app, { micApps: [], events: [], meet: { ...room, room: 'xyz-jklm-nop', state: 'ended' } })
      await advance(app, 5000); expect((await note())?.state).toBe('recording')
      await observe(manual ? 'closed' : 'ended'); await advance(app, 2000)
      expect((await note())?.state).toBe('recording')
      await advance(app, 3000)
      await expect.poll(async () => (await note())?.state).toMatch(/^(stopped|done)$/)
      expect(cards(app)).toBe(0)
    } finally { await app.close() }
  })
}
