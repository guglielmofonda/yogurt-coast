import { openFromCorner } from './cornerNavigation'
import { _electron, expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('guides Coast setup and shows screenshot features only while Coast is installed', async () => {
  const profile = mkdtempSync(join(process.env.YOGURT_TEST_ROOT ?? tmpdir(), 'coast-setup-'))
  const cli = join(profile, 'coast')
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile,
    YOGURT_FAKE_COAST_CLI: cli, YOGURT_FAKE_COAST_FIXTURE: profile,
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const id = randomUUID(), now = Date.now() - 60_000
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,ended_at) VALUES(?,'Sample call','done',?,?)").run(id, now, now + 1000)
      db.prepare('INSERT INTO coast_screen_text(meeting_id,file,captured_at,text) VALUES(?,?,?,?)').run(id, 'frame.png', now, 'Quartzslide')
    } finally { db.close() }
    const openMeeting = () => page.evaluate(id => window.yogurt.nav.go('/note/' + id), id)
    const searchSlide = () => page.evaluate(() => window.yogurt.search.query('Quartzslide'))
    const tab = page.getByRole('tab', {name: 'Screenshots'})
    await openMeeting()
    await expect(page.getByRole('tab', {name: 'My notes'})).toBeVisible()
    await expect(tab).toHaveCount(0)
    expect(await searchSlide()).toHaveLength(0)
    await openFromCorner(page, 'settings-open')
    const settings = page.getByTestId('coast-settings'), status = settings.getByRole('status')
    await expect(settings.getByRole('link', {name: 'Download Coast Local'})).toHaveAttribute('href', 'https://coast.app/')
    await expect(settings.getByText(/enable Command Line Interface/)).toBeVisible()
    await expect(status).toHaveText('Not installed')
    symlinkSync(join(import.meta.dirname, 'fixtures/coast-cli.cjs'), cli)
    await settings.getByRole('button', {name: 'Check now'}).click()
    await expect(status).toHaveText('Installed, not connected')
    writeFileSync(join(profile, 'bridge-on'), '')
    await settings.getByRole('button', {name: 'Check now'}).click()
    await expect(status).toHaveText('Connected')
    await openMeeting()
    await tab.click()
    expect(await searchSlide()).toHaveLength(1)
    unlinkSync(cli)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(tab).toHaveCount(0)
    await expect(page.getByRole('tabpanel', {name: 'Screenshots'})).toHaveCount(0)
    await expect(page.getByRole('tab', {name: 'Summary'})).toBeVisible()
    expect(await searchSlide()).toHaveLength(0)
  } finally { await app.close() }
})

test('imports only after stop, retries Coast, excludes pauses, and reopens a saved screenshot', async () => {
  const profile = mkdtempSync(join(process.env.YOGURT_TEST_ROOT ?? tmpdir(), 'coast-e2e-'))
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_COAST_FIXTURE: profile,
    YOGURT_FAKE_COAST_CLI: join(import.meta.dirname, 'fixtures/coast-cli.cjs'),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const screenshots = page.getByRole('tab', { name: 'Screenshots' })
    await expect(screenshots).toHaveCount(0)
    const id = await page.evaluate(async () => (await window.yogurt.nav.current()).slice('/note/'.length))
    const recordingTime = () => new Promise(resolve => setTimeout(resolve, 2200))
    await recordingTime()
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'true')
    const paused = Date.now()
    await recordingTime()
    const resumed = Date.now()
    await page.getByTestId('note-pause').click()
    await recordingTime()
    expect(existsSync(join(profile, 'ranges'))).toBe(false)
    await page.getByTestId('note-stop').click()
    const gallery = page.getByRole('tabpanel', { name: 'Screenshots' })
    await screenshots.click()
    await expect(screenshots).toHaveAttribute('aria-selected', 'true')
    await expect(gallery.getByText("Coast couldn't provide frames for this recording.")).toBeVisible({ timeout: 30_000 })
    await expect(gallery.getByRole('button', { name: 'Try again' })).toBeVisible()
    await page.getByTestId('note-notes-tab').click()
    await page.getByTestId('note-mine').fill('https://example.test/workshop')
    await screenshots.click()
    await page.evaluate(id => window.yogurt.notes.setEnhanced(id, 'The team discussed the workshop.', 1), id)
    writeFileSync(join(profile, 'ready'), '')
    await gallery.getByRole('button', { name: 'Try again' }).click()
    await expect(gallery.getByRole('button', { name: 'Enlarge screenshot' })).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => page.evaluate(id => window.yogurt.coast.get(id), id)).toMatchObject({ status: 'done' })
    const evidence = await app.evaluate(() => {
      const fake = (globalThis as unknown as { __fake__: { prompts(): { notes: string[] } } }).__fake__
      const prompt = fake.prompts().notes.find(p => p.startsWith('Select screenshots to attach'))
      return prompt && JSON.parse(prompt.split('\n').at(-1)!)
    })
    expect(evidence).toMatchObject({ notes: 'https://example.test/workshop', summary: 'The team discussed the workshop.' })
    const hits = await page.evaluate(() => window.yogurt.search.query('Juniper observatory'))
    expect(hits).toEqual(expect.arrayContaining([expect.objectContaining({ meetingId: id })]))
    const ranges = readFileSync(join(profile, 'ranges'), 'utf8').trim().split('\n').map(s => s.split('|').map(x => new Date(x).getTime()))
    expect(ranges).toHaveLength(3)
    expect(ranges[0]).toEqual(ranges[1])
    expect(ranges[1][1]).toBeLessThanOrEqual(paused)
    expect(ranges[2][0]).toBeGreaterThanOrEqual(resumed)
    expect((await page.evaluate(id => window.yogurt.coast.get(id), id))?.files).toHaveLength(1)
    expect(await page.evaluate(id => window.yogurt.coast.image(id, '../settings.json'), id)).toBeNull()
    await gallery.getByRole('button', { name: 'Enlarge screenshot' }).click()
    await expect(page.getByTestId('coast-full-image').getByRole('img')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByTestId('note-notes-tab').click()
    await expect(gallery).toBeHidden()
    await expect(page.getByTestId('note-mine')).toContainText('example.test/workshop')
    await page.keyboard.press('Meta+k')
    await page.getByTestId('search-input').fill('Juniper observatory')
    await page.getByTestId('search-result').filter({ hasText: /Screenshot.*Juniper/i }).click()
    await expect(screenshots).toHaveAttribute('aria-selected', 'true')
    await expect(gallery.getByRole('img')).toBeVisible()
    await page.reload()
    await screenshots.click()
    await expect(gallery.getByRole('img')).toBeVisible()
    await page.getByTestId('note-notes-tab').click()
    await page.getByTestId('nav-chat').click()
    const input = page.getByTestId('chat-page-input')
    await input.fill('Juniper observatory')
    await input.press('Enter')
    await expect(page.getByTestId('chat-page-turn')).toHaveAttribute('data-status', 'done')
    await page.getByTestId('source-citation').first().click()
    await page.getByTestId('citation-open').filter({ hasText: 'Open screenshot' }).click()
    await expect(screenshots).toHaveAttribute('aria-selected', 'true')
    await expect(gallery.getByRole('img')).toBeVisible()
  } finally { await app.close() }
})

test('reviews a legacy camera frame, removes its searchable OCR and can restore the original', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-legacy-coast-'))
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_COAST_FIXTURE: profile,
    YOGURT_FAKE_COAST_CLI: join(import.meta.dirname, 'fixtures/coast-cli.cjs'),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const at = Math.floor((Date.now() - 60000) / 1000) * 1000, id = randomUUID()
    const file = at + '-' + at / 1000 + '.png', folder = join(profile, 'meetings', id, 'coast')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, file), readFileSync(join(import.meta.dirname, 'fixtures/coast-slide.png')))
    writeFileSync(join(profile, 'camera-only'), '')
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,ended_at) VALUES(?,'Earlier call','done',?,?)").run(id,at-2000,at+2000)
      db.prepare('INSERT INTO coast_screen_text(meeting_id,file,captured_at,text) VALUES(?,?,?,?)').run(id,file,at,'UnrelatedQuartzInbox')
    } finally { db.close() }
    await page.evaluate(id => window.yogurt.nav.go('/note/' + id), id)
    await expect(page.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected','true')
    await page.getByRole('tab', { name: 'Screenshots' }).click()
    await page.getByRole('button', { name: 'Review earlier screenshots' }).click()
    await expect(page.getByText('No shared content was selected for this meeting.')).toBeVisible()
    expect(await page.evaluate(() => window.yogurt.search.query('UnrelatedQuartzInbox'))).toEqual([])
    expect(await page.evaluate(([id,file]) => window.yogurt.coast.image(id,file), [id,file])).toBeNull()
    await page.getByRole('button', { name: 'Restore earlier selection' }).click()
    await expect(page.getByRole('button', {name: /Enlarge screenshot/})).toBeVisible()
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.search.query('Juniper observatory'))).map(x => x.meetingId)).toContain(id)
  } finally { await app.close() }
})

test('rechecks old excluded images without exposing the originals and restores a Zoom presentation crop', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-zoom-review-'))
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_COAST_FIXTURE: profile,
    YOGURT_FAKE_COAST_CLI: join(import.meta.dirname, 'fixtures/coast-cli.cjs'),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const at = Math.floor((Date.now() - 60000) / 1000) * 1000, id = randomUUID()
    const files = [at, at + 2000].map(t => t + '-' + t / 1000 + '.png')
    const folder = join(profile, 'meetings', id, 'coast'), source = readFileSync(join(import.meta.dirname, 'fixtures/coast-zoom-slide.png'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(profile, 'camera-only'), '')
    writeFileSync(join(profile, 'named-zoom'), String(at / 1000))
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,ended_at) VALUES(?,'Earlier presentation','done',?,?)").run(id,at-2000,at+5000)
      for (const file of files) {
        writeFileSync(join(folder, file), source)
        db.prepare("INSERT INTO coast_screen_review(meeting_id,file,state) VALUES(?,?,'hidden')").run(id,file)
      }
    } finally { db.close() }
    await page.evaluate(id => window.yogurt.nav.go('/note/' + id), id)
    await page.getByRole('tab', {name:'Screenshots'}).click()
    const review = page.getByRole('button', { name: 'Review earlier screenshots' })
    expect(await page.evaluate(([id,file]) => window.yogurt.coast.image(id,file), [id,files[0]] as const)).toBeNull()
    await review.click()
    await expect(page.getByRole('button', {name:'Enlarge screenshot'})).toHaveCount(1)
    await expect(review).toHaveCount(0)
    const reviewed = await page.evaluate(id => window.yogurt.coast.get(id), id)
    expect(reviewed?.files).toEqual([files[0]])
    expect(await page.evaluate(([id,name]) => window.yogurt.coast.image(id,name),[id,files[1]] as const)).toBeNull()
    expect(readFileSync(join(folder, files[0]))).toEqual(source)
    const crop = readFileSync(join(folder, 'reviewed', files[0]))
    expect(crop.readUInt32BE(16)).toBeLessThan(source.readUInt32BE(16))
    expect(crop.readUInt32BE(20)).toBeLessThan(source.readUInt32BE(20))
    expect(await page.evaluate(() => window.yogurt.search.query('PrivateChatCanary'))).toEqual([])
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.search.query('Juniper observatory'))).map(h => h.meetingId)).toContain(id)
  } finally { await app.close() }
})

test('browses a scrollable grid, opens any original, and jumps to a screenshot search hit', async ({}, info) => {
  const profile = mkdtempSync(join(process.env.YOGURT_TEST_ROOT ?? tmpdir(), 'coast-gallery-'))
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_COAST_FIXTURE: profile,
    YOGURT_FAKE_COAST_CLI: join(import.meta.dirname, 'fixtures/coast-cli.cjs'),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const win = await app.browserWindow(page)
    await win.evaluate(w => w.setContentSize(1200, 740))
    const id = randomUUID()
    const folder = join(profile, 'meetings', id, 'coast')
    mkdirSync(folder, { recursive: true })
    const start = new Date(2026, 0, 12, 10).getTime()
    const frames = Array.from({ length: 24 }, (_, index) => start + index * 60_000)
    const file = (index: number) => `${frames[index]}-${index + 1}.png`
    const slides = await page.evaluate(count => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 500
      const ctx = canvas.getContext('2d')!
      return Array.from({ length: count }, (_, i) => {
        ctx.fillStyle = ['#254e67', '#604163', '#265951', '#704634'][i % 4]
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.fillStyle = 'white'
        ctx.font = '36px sans-serif'
        ctx.fillText(`Workshop slide ${i + 1}`, 48, 88)
        return canvas.toDataURL().split(',')[1]
      })
    }, frames.length)
    // Write in reverse order to ensure timestamps determine the layout.
    for (let i = frames.length - 1; i >= 0; i--) writeFileSync(join(folder, file(i)), slides[i], 'base64')
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,ended_at) VALUES(?,?,'done',?,?)")
        .run(id, 'Workshop review', start, frames.at(-1)! + 60_000)
      db.prepare('INSERT INTO notes(meeting_id,mine) VALUES(?,?)').run(id, 'Workshop notes')
      db.prepare('INSERT INTO coast_screen_text(meeting_id,file,captured_at,text) VALUES(?,?,?,?)')
        .run(id, file(23), frames[23], 'Ultramarine storyboard')
    } finally { db.close() }

    await page.evaluate(id => window.yogurt.nav.go(`/note/${id}`), id)
    const tab = page.getByRole('tab', { name: 'Screenshots' })
    await tab.click()
    const gallery = page.getByRole('tabpanel', { name: 'Screenshots' })
    const grid = gallery.getByRole('list')
    const tiles = grid.getByRole('button')
    await expect(tiles).toHaveCount(frames.length)
    expect(await tiles.evaluateAll(buttons => buttons.map(b => Number(b.getAttribute('data-captured-at'))))).toEqual(frames)
    const columns = () => grid.evaluate(list => getComputedStyle(list).gridTemplateColumns.split(' ').length)
    const wideColumns = await columns()
    expect(wideColumns).toBeGreaterThan(1)
    const previews = grid.locator('img[src^="data:image/jpeg;"]')
    await expect(tiles.first().getByRole('img')).toBeVisible()
    expect(await previews.count()).toBeLessThan(frames.length)
    expect(await tiles.first().getByRole('img').evaluate(img => {
      const { naturalWidth, naturalHeight } = img as HTMLImageElement
      return [naturalWidth, naturalHeight]
    })).toEqual([512, 320])
    await expect(tiles.nth(wideColumns).getByRole('img')).toBeVisible()
    await page.screenshot({ path: info.outputPath('screenshot-grid.png') })

    const selected = tiles.nth(16)
    const time = await selected.locator('time').innerText()
    await selected.click()
    const dialog = page.getByRole('dialog', { name: 'Screenshot · ' + time })
    await expect(dialog.getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,' + slides[16])
    await page.keyboard.press('Escape')
    await expect(selected).toBeFocused()
    await expect(selected).toBeInViewport()

    await page.setViewportSize({ width: 540, height: 600 })
    await expect.poll(columns).toBe(2)
    await page.setViewportSize({ width: 420, height: 600 })
    await expect.poll(columns).toBe(1)
    expect(await grid.evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true)
    await page.getByTestId('note-notes-tab').click()
    await page.keyboard.press('Meta+k')
    await page.getByTestId('search-input').fill('Ultramarine storyboard')
    await page.getByTestId('search-result').filter({ hasText: /Screenshot.*Ultramarine/i }).click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(tiles.last()).toBeFocused()
    await expect(tiles.last()).toBeInViewport()
    await tiles.last().press('Enter')
    await expect(page.getByTestId('coast-full-image').getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,' + slides[23])
  } finally { await app.close() }
})

test('previews summary screenshots on hover or focus, opens originals and follows edits', async ({}, info) => {
  const profile = mkdtempSync(join(process.env.YOGURT_TEST_ROOT ?? tmpdir(), 'coast-summary-'))
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_COAST_FIXTURE: profile,
    YOGURT_FAKE_COAST_CLI: join(import.meta.dirname, 'fixtures/coast-cli.cjs'),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const id = randomUUID(), start = Date.now() - 3_600_000
    const file = `${start + 10_000}-1.png`, other = `${start + 15_000}-2.png`, missingFile = `${start + 20_000}-3.png`
    const folder = join(profile, 'meetings', id, 'coast')
    mkdirSync(folder, { recursive: true })
    const png = readFileSync(join(import.meta.dirname, 'fixtures/coast-slide.png'))
    writeFileSync(join(folder, file), png)
    const second = await app.evaluate(({ nativeImage }) =>
      nativeImage.createFromBitmap(Buffer.alloc(40 * 30 * 4, 255), { width: 40, height: 30 }).toPNG().toString('base64'))
    writeFileSync(join(folder, other), second, 'base64')
    const paragraph = 'Enrollment goal **2,500**, current pace **1,740**.'
    const summary = ['Workshop discussion', ...Array.from({ length: 22 }, (_, i) => '- Workshop topic ' + (i + 1)),
      '- ' + paragraph, '- Violet storyboard review.', '- Contact the venue manager.'].join('\n')
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,ended_at) VALUES(?,?,'done',?,?)").run(id, 'Workshop', start, start + 60_000)
      db.prepare('INSERT INTO notes(meeting_id,enhanced) VALUES(?,?)').run(id, summary)
      const add = db.prepare('INSERT INTO coast_screen_text(meeting_id,file,captured_at,text) VALUES(?,?,?,?)')
      add.run(id, file, start + 10_000, 'Enrollment goal 2500. Current pace 1740.')
      add.run(id, other, start + 15_000, 'Violet storyboard review.')
      add.run(id, missingFile, start + 20_000, 'Contact the venue manager.')
    } finally { db.close() }

    await page.evaluate(id => window.yogurt.nav.go(`/note/${id}`), id)
    const summaryTab = page.getByRole('tab', { name: 'Summary' })
    await summaryTab.click()
    const editor = page.getByTestId('note-enhanced-editor')
    const links = editor.getByRole('button', { name: /^Image · Open screenshot/ })
    const link = editor.locator('p').filter({ hasText: /enrollment goal/i }).getByRole('button')
    const otherLink = editor.locator('p').filter({ hasText: 'Violet storyboard' }).getByRole('button')
    await expect(links).toHaveCount(2)
    await expect(link).toHaveText('Image')
    const preview = page.getByTestId('summary-image-preview')
    const photo = preview.getByRole('img')
    const dialog = page.getByTestId('coast-full-image')
    await link.scrollIntoViewIfNeeded()
    const scrollTop = () => editor.evaluate(el => el.closest('.note-notes-pane')!.scrollTop)
    const before = await scrollTop()
    await expect(preview).toHaveCount(0)
    await link.hover()
    await expect(photo).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
    await expect(preview.locator('time')).toHaveAttribute('datetime', new Date(start + 10_000).toISOString())
    await expect(preview).toBeInViewport({ ratio: 1 })
    await expect(dialog).toHaveCount(0)
    await expect(link).not.toBeFocused()
    const pixelWidth = () => photo.evaluate(img => (img as HTMLImageElement).naturalWidth)
    await expect.poll(pixelWidth).toBe(980)
    await page.screenshot({ path: info.outputPath('summary-image-hover.png') })
    await photo.hover()
    await expect(photo).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(preview).toBeHidden()

    await link.hover()
    await expect(photo).toBeVisible()
    await otherLink.hover()
    await expect(preview.locator('time')).toHaveAttribute('datetime', new Date(start + 15_000).toISOString())
    await expect.poll(pixelWidth).toBe(40)
    await page.mouse.move(10, 10)
    await expect(preview).toBeHidden()
    await page.keyboard.press('Tab')
    await link.focus()
    await expect(photo).toBeVisible()
    await link.press('Escape')
    await expect(preview).toBeHidden()
    await expect(link).toBeFocused()
    await link.press('Enter')
    await expect(dialog.getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,' + png.toString('base64'))
    await page.keyboard.press('Escape')
    await expect(link).toBeFocused()
    await expect(summaryTab).toHaveAttribute('aria-selected', 'true')
    expect(await scrollTop()).toBe(before)
    expect(await page.evaluate(async id => (await window.yogurt.notes.get(id)).enhanced, id)).toBe(summary)

    await editor.fill('Book the courtyard for the team.')
    await expect(link).toHaveCount(0)
    await expect.poll(() => page.evaluate(async id => (await window.yogurt.notes.get(id)).enhanced, id)).toBe('Book the courtyard for the team.')
    await editor.fill('The enrollment goal is 2500 with a current pace of 1740.')
    await expect(link).toBeVisible()
    await link.hover()
    await expect(photo).toBeVisible()
    await link.click()
    await expect(preview).toBeHidden()
    await expect(dialog.getByRole('img')).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(link).toBeFocused()
  } finally { await app.close() }
})
