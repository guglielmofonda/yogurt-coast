import { _electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('creates a local folder rule and a searchable tag from Automations', async () => {
  const app = await _electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-rules-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(n: number): void } }).__fake__.manyMeetings(2))
    const folder = await page.evaluate(() => window.yogurt.folders.create('Operations'))
    await page.reload()
    const card = page.getByTestId('past-note').filter({ hasText: 'Weekly sync' }).first()
    await card.click()
    const id = await page.evaluate(async () => (await window.yogurt.nav.current()).slice('/note/'.length))
    await page.getByTestId('nav-automations').click()
    const add = page.getByRole('button', { name: 'New rule' })
    const form = page.getByRole('form', { name: 'New rule' })
    await add.click()
    await form.getByLabel('Match by', { exact: true }).selectOption('title')
    await form.getByLabel('Meeting title', { exact: true }).fill('Weekly sync')
    await form.getByLabel('Folder', { exact: true }).selectOption(folder!.id)
    await form.getByRole('button', { name: 'Save rule' }).click()
    await expect.poll(() => page.evaluate(async id => (await window.yogurt.folders.of(id)).map(f => f.name), id)).toContain('Operations')
    await add.click()
    await form.getByLabel('Match by', { exact: true }).selectOption('title')
    await form.getByLabel('Meeting title', { exact: true }).fill('Weekly sync')
    await form.getByLabel('Action', { exact: true }).selectOption('tag')
    await form.getByLabel('Tag', { exact: true }).fill('Weekly planning')
    await form.getByRole('button', { name: 'Save rule' }).click()
    await expect(page.getByText('Exact meeting title → #Weekly planning')).toBeVisible()
    await page.getByTestId('nav-home').click()
    await card.click()
    await expect(page.getByLabel('Tags').getByText('#Weekly planning')).toBeVisible()
    expect((await page.evaluate(() => window.yogurt.search.query('Weekly planning'))).some(row => row.meetingId === id)).toBe(true)
    await page.reload()
    await page.getByTestId('nav-automations').click()
    await expect(page.getByRole('checkbox', { name: /Enable rule/ })).toHaveCount(2)
  } finally { await app.close() }
})
