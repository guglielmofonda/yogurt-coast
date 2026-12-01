import { expect, it } from 'vitest'
import { sharedWindow } from '../src/main/coastSharing'
import { zoomPresentation } from '../src/main/coastZoom'

const frame = { id: 21, at: 1780000000000 }
const header = { frame_id: frame.id, timestamp: new Date(frame.at).toISOString() }
const label = 'Casey Chen’s screen', title = 'Quarterly revenue and sales', line = 'The forecast for next quarter'
const rect = (text: string, x: number, y: number, width: number, height = 22) => ({ text, x, y, width, height })
const boxes = [rect('Meeting', 100, 50, 85), rect(label, 330, 50, 190), rect(title, 352, 320, 350),
  rect(line, 360, 460, 355), rect('4000', 490, 410, 54), rect('Sam', 952, 250, 44)]
const viewer = { application: 'Zoom', window_title: 'Zoom Meeting', visible: '78%', size: '1200x800 (96.0%)', texts: ['Meeting', label, title, line, '4000'] }
const strip = { application: 'Zoom', window_title: 'zoom floating video window', visible: '100%', size: '200x500 (10.0%)', texts: ['Sam'] }
const scene = { ...header, application: 'zoom.us', title: 'Zoom Meeting', main_windows: [viewer], overlays: [strip] }
function inspect(raw = scene, layout = boxes) {
  const match = sharedWindow(JSON.stringify(raw), frame)
  return match && 'viewer' in match ? zoomPresentation(match, JSON.stringify({ ...header, boxes: layout })) : null
}

it('recognizes the native named share tab next to Meeting and keeps unobstructed document pixels', () => {
  const view = inspect()
  expect(view?.text).toContain(title)
  expect(view?.text).not.toMatch(/Casey|Meeting|Sam/)
  expect(view!.crop!.x).toBeLessThan(352)
  expect(view!.crop!.x + view!.crop!.width).toBeGreaterThan(715)
  expect(view!.crop!.x + view!.crop!.width).toBeLessThan(800)
})
it('requires a share header and document evidence, and refuses unknown obstructions or side work', () => {
  expect(inspect(scene, boxes.map(b => b.text === label ? { ...b, y: 370 } : b))).toBeNull()
  expect(inspect(scene, boxes.slice(0, 2))).toBeNull()
  expect(inspect({ ...scene, application: 'Calendar', title: 'Calendar' })).toBeNull()
  expect(inspect({ ...scene, overlays: [{ ...strip, texts: [] }] })).toBeNull()
  const tab = sharedWindow(JSON.stringify(scene), frame)
  if (!tab || !('viewer' in tab)) throw Error('Expected a Zoom share tab')
  expect(() => zoomPresentation(tab, JSON.stringify({ ...header, frame_id: 99, boxes }))).toThrow('layout unavailable')
})
it('isolates the underlying viewer when Zoom’s own panel is focused, or skips it if the panel cannot be placed', () => {
  expect(inspect({ ...scene, title: strip.window_title, main_windows: [strip, viewer], overlays: [] })?.text).toContain(line)
  expect(inspect({ ...scene, title: strip.window_title, main_windows: [{ ...strip, texts: [] }, viewer], overlays: [] })).toBeNull()
})
