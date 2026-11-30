import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

test('prep opens earlier notes from an upcoming meeting and keeps their sources in follow-up answers', async ({}, info) => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-prep-'))
  const app = await electron.launch({args: [join(import.meta.dirname, '../out/main/index.js')], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_SELECTED_CALENDARS: '', YOGURT_USER_DATA: profile }})
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const db = new DatabaseSync(join(profile, 'yogurt.db'))
    const target = randomUUID(), latest = randomUUID(), now = Date.now(), day = 86_400_000
    const maya = JSON.stringify([{name:'Maya Lane',email:'maya@example.test'}])
    try {
      const add = db.prepare('INSERT INTO meetings(id,title,state,started_at,event_id,attendees) VALUES(?,?,?,?,?,?)')
      const notes = db.prepare('INSERT INTO notes(meeting_id,enhanced) VALUES(?,?)')
      add.run(target, 'Maya – Jules', 'prepared', now + day, 'prep-event', maya)
      const history = [
        [latest, 'Atlas design review', maya, 'Maya chose the cobalt cover.'],
        [randomUUID(), 'Maya - Jules', '[]', 'Check the copper paper samples.'],
        [randomUUID(), 'Prototype review', maya, 'Send the new binder proof.'],
        [randomUUID(), 'Materials review', maya, 'Discuss the print schedule.'],
        [randomUUID(), 'Weekly sync', '[]', 'Unrelated agenda.'],
      ]
      history.forEach(([id,title,people,summary], i) => {
        add.run(id,title,'done',now - day * (i + 1),null,people)
        notes.run(id,summary)
      })
    } finally { db.close() }

    await page.evaluate(id => window.yogurt.nav.go(`/note/${id}`), target)
    const prep = page.getByTestId('meeting-prep')
    await expect(prep.getByRole('heading',{name:/Previous meetings.*4/})).toBeVisible()
    await expect(prep.getByText('Same meeting title')).toBeVisible()
    await expect(prep.getByText('Weekly sync')).toHaveCount(0)
    await prep.getByRole('button',{name:'Show All'}).click()
    await expect(prep.getByText('Materials review')).toBeVisible()
    await prep.getByRole('button',{name:'Show fewer'}).click()
    await page.screenshot({path:info.outputPath('meeting-prep.png')})

    await prep.getByRole('button',{name:'Prep me for this meeting'}).click()
    const panel = page.getByTestId('chat-panel'), turns = panel.getByTestId('chat-turn')
    await expect(turns.last()).toHaveAttribute('data-status','done',{timeout:20_000})
    await expect(panel.getByTestId('chat-answer')).toContainText('Atlas design review')
    await panel.getByTestId('chat-input').fill('based on past meetings')
    await panel.getByTestId('chat-input').press('Enter')
    await expect(turns).toHaveCount(2)
    await expect(turns.last()).toHaveAttribute('data-status','done',{timeout:20_000})
    await turns.last().getByTestId('source-citation').first().click()
    await page.getByTestId('citation-open').click()
    await expect(page.getByTestId('note-title')).toContainText('Atlas design review')
    await expect.poll(() => page.evaluate(()=>window.yogurt.nav.current())).toBe(`/note/${latest}`)
    await expect(page.getByText('Maya chose the cobalt cover.',{exact:true}).first()).toBeVisible()
  } finally { await app.close() }
})
