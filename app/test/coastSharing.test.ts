import { expect, it } from 'vitest'
import { sharedWindow } from '../src/main/coastSharing'

const frame = { id: 8, at: 1780000000000 }
const row = (app: string, title: string, texts: string[], domain?: string) => ({
  frame_id: frame.id, timestamp: new Date(frame.at).toISOString(), application: app, title, domain,
  main_windows: [{ application: app, window_title: title, visible: '100%', texts }], overlays: [] as object[],
})
const read = (raw: unknown) => {
  const match = sharedWindow(JSON.stringify(raw), frame)
  return match && !('viewer' in match) ? match : null
}

it('accepts an explicit presentation inside the foreground call and only uses that window’s content', () => {
  const call = row('zoom.us', 'Zoom Meeting', ["You are viewing Casey’s screen", 'Launch plan, April deliverables'])
  call.main_windows.push({ application: 'Slack', window_title: 'Chat', visible: '20%', texts: ['Private sidebar'] })
  expect(read(call)?.text).toBe('Launch plan, April deliverables')
  expect(read(row('Arc', 'Meet', ['Casey is presenting', 'Q2 forecast'], 'meet.google.com'))?.text).toBe('Q2 forecast')
  call.main_windows[0].visible = '55%'
  expect(read(call)).toBeNull()
})
it('drops camera galleries, call chat, calendars and an unrelated tab even with sharing elsewhere', () => {
  for (const scene of [
    row('Zoom', 'Zoom Meeting', ['Casey', 'Jamie', 'Mute', 'Participants', 'Share Screen']),
    row('Zoom', 'Meeting chat', ['Casey is presenting', 'April deliverables']),
    row('Chrome', 'Calendar', ['You are viewing Casey’s screen'], 'calendar.google.com'),
    row('Notion', 'Monday KickOff deck', ['Q2 forecast', 'Share']),
    row('Arc', 'Spreadsheet', ['Casey is presenting', 'Quarterly forecast'], 'sheets.google.com'),
    row('Arc', 'Not Meet', ['Casey is presenting'], 'meet.google.com.example.test'),
  ]) {
    scene.main_windows.push({ application: 'Zoom', window_title: 'Zoom Meeting', visible: '80%', texts: ['Casey is presenting'] })
    scene.overlays.push({ application: 'Zoom', texts: ['You are screen sharing', 'Stop Share'] })
    expect(read(scene)).toBeNull()
  }
})
it('requires the native sharing toolbar to name the focused source window', () => {
  const deck = row('Notion', 'Demo slides', ['Launch milestones'])
  deck.overlays.push({ application: 'Zoom', window_title: 'Screen sharing toolbar', texts: ['Sharing window: Other slides'] })
  expect(read(deck)).toBeNull()
  deck.overlays.push({ application: 'Zoom', window_title: 'Screen sharing toolbar', texts: ['Sharing window: Demo slides'] })
  expect(read(deck)?.text).toBe('Launch milestones')
})

it('accepts a viewer indicator from the foreground call’s sharing toolbar', () => {
  const call = row('Zoom', 'Zoom Meeting', ['Chart of weekly revenue'])
  call.overlays.push({ application: 'Zoom', window_title: 'Screen share', texts: ["You are viewing Casey's screen"] })
  expect(read(call)?.text).toBe('Chart of weekly revenue')
})

it('requires a tab-specific browser indicator and refuses a missing or mismatched record', () => {
  const doc = row('Arc', 'Product demo', ['Demo step'], 'docs.google.com')
  doc.overlays.push({ application: 'Arc', texts: ['Sharing this tab to meet.google.com'] })
  expect(read(doc)?.text).toBe('Demo step')
  expect(() => read({ ...doc, frame_id: 7 })).toThrow()
  expect(() => read({ ...doc, main_windows: undefined })).toThrow()
})
