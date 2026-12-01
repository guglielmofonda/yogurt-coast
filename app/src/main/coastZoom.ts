import type { CoastFrame } from './coastSelection'

type Box = { x: number; y: number; width: number; height: number; text: string }
type Bounds = { left: number; top: number; right: number; bottom: number }
export type CoastWindow = { application?: string; bundle_id?: string; window_title?: string; visible?: string; size?: string; texts?: string[] }
export type ZoomShareTab = { frame: CoastFrame; viewer: CoastWindow; inFront: CoastWindow[]; label: string }
export type PresentationFrame = CoastFrame & { crop?: { x: number; y: number; width: number; height: number } }

const normalized = (s: string) => s.normalize('NFKC').replace(/[’‘]/g, "'").toLowerCase().trim()
export const isZoom = (app?: string) => /^(zoom(?:\.us| workplace)?|us\.zoom\.xos)$/i.test(app ?? '')
export const zoomPanel = (title: string) => /^(?:meeting chat|zoom floating video window)$/i.test(title)
export function findZoomTab(frame: CoastFrame, windows: CoastWindow[], overlays: CoastWindow[]): ZoomShareTab | undefined {
  if (!isZoom(frame.app) || !/^(?:Zoom Meeting|Zoom Webinar)$/i.test(frame.title) && !zoomPanel(frame.title)) return
  const index = windows.findIndex(w => isZoom(w.application) && /^(?:Zoom Meeting|Zoom Webinar)$/i.test(w.window_title ?? ''))
  if (index < 0) return
  const viewer = windows[index], lines = viewer.texts ?? []
  if (!(parseFloat(viewer.visible ?? '') >= 50) || !lines.some(s => /^(?:meeting|webinar)$/i.test(s.trim()))) return
  const label = lines.find(s => /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._'()-]{0,68}'s (?:shared )?screen$/u.test(normalized(s)))
  if (label) return { frame, viewer, label: normalized(label), inFront: [...overlays, ...windows.slice(0, index)] }
}

const contains = (r: Bounds, b: Box) => b.x >= r.left && b.y >= r.top && b.x + b.width <= r.right && b.y + b.height <= r.bottom
const boundsOf = (boxes: Box[]): Bounds => ({ left: Math.min(...boxes.map(b => b.x)), top: Math.min(...boxes.map(b => b.y)),
  right: Math.max(...boxes.map(b => b.x + b.width)), bottom: Math.max(...boxes.map(b => b.y + b.height)) })
const sizeOf = (w: CoastWindow) => {
  const size = /^(\d+)x(\d+)\b/.exec(w.size ?? '')
  return size && { width: Number(size[1]), height: Number(size[2]) }
}
const notUI = (s: string) => !/(?:\.{2,}|…)$/.test(s.trim()) &&
  !/^(?:you are viewing|1 teammate is a guest|search in |invite to |meeting controls|leave meeting)/i.test(s.trim())

/** The OCR coordinates are in the desktop image. Window ownership comes from Coast's frame record.
 * An occluder's exact origin is unknown. Its size and the words inside it bound every possible position. */
function obstacles(windows: CoastWindow[], boxes: Box[]): Bounds[] | null {
  const result: Bounds[] = []
  const locations = new Map<string, Box[]>()
  for (const b of boxes) { const key = normalized(b.text); const seen = locations.get(key) ?? []; seen.push(b); locations.set(key, seen) }
  for (const w of windows) {
    const words = w.texts ?? []
    if (!words.length && !(parseFloat(w.visible ?? '') > 0)) continue
    const size = sizeOf(w)
    const points = words.flatMap(s => { const hits = locations.get(normalized(s)); return hits?.length === 1 ? hits : [] })
    if (!size || !points.length) return null
    const r = boundsOf(points)
    if (r.right - r.left > size.width + 3 || r.bottom - r.top > size.height + 3) return null
    result.push({ left: r.right - size.width - 3, right: r.left + size.width + 3,
      top: r.bottom - size.height - 3, bottom: r.top + size.height + 3 })
  }
  return result
}

function exclude(r: Bounds, obstacle: Bounds, text: Box[]): Bounds {
  if (obstacle.right <= r.left || obstacle.left >= r.right || obstacle.top >= r.bottom || obstacle.bottom <= r.top) return r
  const alternatives = [{ ...r, right: obstacle.left }, { ...r, left: obstacle.right },
    { ...r, bottom: obstacle.top }, { ...r, top: obstacle.bottom }]
  const score = (a: Bounds) => text.filter(b => contains(a, b)).reduce((n, b) => n + Math.min(80, b.text.length), 0)
  return alternatives.reduce((best, a) => score(a) > score(best) ? a : best)
}

/** A named tab alone can be inactive. Require the paired Zoom header and actual document or chart
 * content underneath it, then return just the unobstructed material. Never substitute the desktop. */
export function zoomPresentation(tab: ZoomShareTab, raw: string): PresentationFrame | null {
  const row = JSON.parse(raw)
  if (row?.frame_id !== tab.frame.id || typeof row.timestamp !== 'string' ||
      Date.parse(row.timestamp.replace(' ', 'T')) !== tab.frame.at || !Array.isArray(row.boxes)) throw Error('Coast layout unavailable')
  const boxes: Box[] = row.boxes.filter((b: Box) => b && typeof b.text === 'string' &&
    [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0)
  const size = sizeOf(tab.viewer)
  if (!size) return null
  const named = boxes.filter(b => normalized(b.text) === tab.label)
  const menu = boxes.find(b => /^(?:meeting|webinar)$/i.test(b.text.trim()) && named.some(n =>
    Math.abs((b.y + b.height / 2) - (n.y + n.height / 2)) <= Math.max(b.height, n.height) * 0.65 &&
    n.x >= b.x + b.width && n.x - b.x < size.width * 0.55 && n.height >= b.height / 2 && n.height <= b.height * 2))
  if (!menu) return null
  const owner = new Set((tab.viewer.texts ?? []).map(normalized))
  const bounds = { left: Math.max(0, menu.x + size.width * .08), right: menu.x + size.width * .76,
    top: menu.y + menu.height * 2.3, bottom: menu.y + size.height * .94 }
  const body = boxes.filter(b => owner.has(normalized(b.text)) && contains(bounds, b) && notUI(b.text))
  const anchors = body.filter(b => b.x + b.width / 2 > menu.x + size.width * .18 &&
    (b.text.trim().split(/\s+/).length >= 3 && b.text.length >= 16 || /^\d[\d,.'\s]*(?:%|[kKmM])?$/.test(b.text.trim())))
  const prose = anchors.filter(b => /\p{L}{2}/u.test(b.text))
  if (prose.length < 2 && !(prose.length && anchors.length >= 5)) return null
  const occupied = obstacles(tab.inFront, boxes)
  if (!occupied) return null
  const range = boundsOf(anchors)
  let crop: Bounds = { left: Math.max(bounds.left, range.left - size.width * .045), right: Math.min(bounds.right, range.right + size.width * .045),
    top: Math.max(bounds.top, range.top - size.height * .06), bottom: Math.min(bounds.bottom, range.bottom + size.height * .06) }
  for (const obstacle of occupied) crop = exclude(crop, obstacle, anchors)
  const x = Math.ceil(crop.left), y = Math.ceil(crop.top)
  const width = Math.floor(crop.right) - x, height = Math.floor(crop.bottom) - y
  const kept = anchors.filter(b => contains(crop, b))
  if (width < size.width * .2 || height < size.height * .12 || kept.length < 2 || !kept.some(b => prose.includes(b))) return null
  return { ...tab.frame, title: tab.viewer.window_title!, text: body.filter(b => contains(crop, b)).map(b => b.text).join(' ').slice(0,1800),
    crop: { x, y, width, height } }
}
