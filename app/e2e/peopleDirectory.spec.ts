import { _electron as electron, expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

test('People in the sidebar opens a searchable local profile, its past note and the upcoming prep', async ({}, info) => {
  const profile = mkdtempSync(join(tmpdir(),'people-'))
  const app = await electron.launch({args:[join(import.meta.dirname,'../out/main/index.js')],env:{...process.env,YOGURT_FAKE:'1',YOGURT_USER_DATA:profile,YOGURT_FAKE_SELECTED_CALENDARS:'work'}})
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const today = Date.now(), day = 86_400_000, pastId = randomUUID()
    const maya = {name:'Maya Lane',email:'maya.lane@example.test'}, ren = {name:'Ren Lee',email:'ren@example.test'}
    const events = [
      {id:'prior',title:'Atlas cover review',start:today - 5 * day,attendees:[maya]},
      {id:'next',title:'Follow-up with Maya',start:today + day,attendees:[maya]},
      {id:'ren',title:'Product check-in',start:today + 2 * day,attendees:[ren]},
      {id:'hidden',calendarId:'off',title:'Other calendar',start:today + day,attendees:[{name:'Hidden Aster',email:'hidden@example.test'}]},
    ].map(e=>({...e,calendarId:e.calendarId || 'work',start:new Date(e.start).toISOString(),end:new Date(e.start+30*60_000).toISOString()}))
    await app.evaluate((_electron,rows) => {
      (globalThis as unknown as {__fake__:{calendarEvents(rows:unknown[]):void}}).__fake__.calendarEvents(rows)
    },events)
    const db = new DatabaseSync(join(profile,'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,source,started_at) VALUES(?,?,'done','import',?)").run(pastId,'Atlas cover review',today - 5 * day + 60_000)
      db.prepare('INSERT INTO notes(meeting_id,mine,enhanced) VALUES(?,?,?)').run(pastId,'','Maya approved the cobalt cover.')
    } finally { db.close() }

    const nav = page.getByTestId('nav-people')
    await nav.click()
    await expect(nav).toHaveAttribute('aria-current','page')
    const directory = page.getByTestId('people-page')
    const search = directory.getByRole('searchbox',{name:'Search people'})
    await expect(directory.getByRole('button',{name:/Maya Lane/})).toBeVisible()
    await expect(directory.getByRole('button',{name:/Hidden Aster/})).toHaveCount(0)
    const heading = await directory.getByRole('heading',{name:'People',exact:true}).boundingBox()
    const toolbar = await page.locator('.workspace-toolbar').boundingBox()
    expect(heading!.y).toBeGreaterThanOrEqual(toolbar!.y + toolbar!.height)
    await page.screenshot({path:info.outputPath('people.png')})
    await search.fill('ren@')
    await expect(directory.getByRole('button',{name:/Ren Lee/})).toBeVisible()
    await expect(directory.getByRole('button',{name:/Maya Lane/})).toHaveCount(0)
    await search.fill('missing person')
    await expect(directory.getByText('No matches')).toBeVisible()
    await search.fill('maya.lane@')
    await search.press('Tab')
    await page.keyboard.press('Enter')
    await expect(directory.getByRole('heading',{name:'Maya Lane'})).toBeVisible()
    await expect(nav).toHaveAttribute('aria-current','page')
    await expect(directory.getByText('Calendar match')).toBeVisible()
    await page.screenshot({path:info.outputPath('person.png')})
    await directory.getByRole('button',{name:/Atlas cover review/}).click()
    await expect(page.getByTestId('note-title')).toContainText('Atlas cover review')
    await page.getByTestId('nav-back').click()
    await expect(directory.getByRole('heading',{name:'Maya Lane'})).toBeVisible()
    await directory.getByRole('button',{name:/Follow-up with Maya/}).click()
    await expect(page.getByTestId('note-title')).toContainText('Follow-up with Maya')
    await expect(page.getByTestId('note-start')).toBeVisible()
    const prep = page.getByTestId('meeting-prep')
    await expect(prep.getByText('Atlas cover review')).toBeVisible()
    await prep.getByRole('button',{name:'Prep me for this meeting'}).click()
    await expect(page.getByTestId('chat-turn').last()).toHaveAttribute('data-status','done',{timeout:20_000})
    await expect(page.getByTestId('chat-answer')).toContainText('Atlas cover review')

    await page.evaluate(()=>window.yogurt.calendar.setEnabled('work',false))
    await nav.click()
    await expect(directory.getByRole('button',{name:/Ren Lee/})).toHaveCount(0)
    await expect(directory.getByRole('button',{name:/Maya Lane/})).toBeVisible()
  } finally { await app.close() }
})

test('a completed call refreshes the attendee summary even before the profile is opened', async () => {
  const profile = mkdtempSync(join(tmpdir(),'people-summary-'))
  const app = await electron.launch({args:[join(import.meta.dirname,'../out/main/index.js')],env:{
    ...process.env, YOGURT_FAKE:'1', YOGURT_USER_DATA:profile, YOGURT_FAKE_LLM_MS:'1',
  }})
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const guest = {name:'Lina March',email:'lina.march@example.test'}
    const prior = randomUUID(), db = new DatabaseSync(join(profile,'yogurt.db'))
    try {
      db.prepare("INSERT INTO meetings(id,title,state,started_at,attendees) VALUES(?,?,'done',?,?)")
        .run(prior,'Print review',Date.now()-86_400_000,JSON.stringify([guest]))
      db.prepare('INSERT INTO notes(meeting_id,mine) VALUES(?,?)').run(prior,'Lina chose the cobalt cover.')
      const next = await page.evaluate(async guest => {
        const call = await window.yogurt.meetings.start(null)
        if ('error' in call) throw Error(call.error)
        await window.yogurt.meetings.setAttendees(call.id,[guest])
        const saved = await window.yogurt.notes.setMine(call.id,'Lina approved the Friday print run.',1)
        if (saved.status !== 'saved') throw Error('Could not save the test note')
        window.yogurt.meetings.stop(call.id)
        return call.id
      },guest)
      await expect.poll(() => db.prepare('SELECT body FROM person_summaries WHERE body LIKE ? AND body LIKE ?')
        .get('%cobalt%','%Friday print run%')?.body,{timeout:30_000}).toBeTruthy()

      await page.getByTestId('nav-people').click()
      const people=page.getByTestId('people-page')
      await people.getByRole('searchbox').fill(guest.email)
      await people.getByRole('button',{name:/Lina March/}).click()
      const summary=people.getByTestId('person-summary')
      await expect(summary).toContainText('Friday print run')
      await expect(summary).toContainText('Written on this device')
      await summary.getByText('Source meetings (2)').click()
      await summary.getByRole('button',{name:/Print review/}).click()
      await expect(page.getByTestId('note-title')).toContainText('Print review')
      expect(next).not.toBe(prior)
    } finally { db.close() }
  } finally { await app.close() }
})
