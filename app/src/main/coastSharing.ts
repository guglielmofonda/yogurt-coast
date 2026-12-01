import type { CoastFrame } from './coastSelection'
import { findZoomTab, isZoom, zoomPanel, type CoastWindow, type ZoomShareTab } from './coastZoom'

// Coast records what was visible locally. A meeting title, a related document or a Share button is insufficient.
type WindowInfo = CoastWindow
type FrameInfo = { frame_id?: number; timestamp?: string; application?: string; domain?: string; title?: string; main_windows?: WindowInfo[]; overlays?: WindowInfo[] }

const norm = (s?: string) => (s ?? '').normalize('NFKC').toLowerCase().trim()
const isCallApp = (s?: string) => /^(zoom(\.us| workplace)?|us\.zoom\.xos|microsoft teams( \(work or school\)| classic)?|com\.microsoft\.teams2?|webex( meetings)?|cisco webex meetings|facetime|com\.apple\.facetime)$/.test(norm(s))
const callDomain = (s?: string) => /^(meet\.google\.com|teams\.(microsoft\.com|live\.com|cloud\.microsoft)|(?:[a-z0-9-]+\.)*(?:zoom\.us|webex\.com))$/.test(norm(s))
const browser = (s?: string) => /^(?:arc|dia|brave browser|firefox|google chrome|microsoft edge|safari|chromium|vivaldi|opera)$/.test(norm(s))
const privateSurface = (f: Pick<CoastFrame, 'app' | 'domain' | 'title'>) =>
  /^(?:(?:apple )?calendar|mail|messages|(?:microsoft )?outlook|slack|yogurt(?: \+ coast)?)$/.test(norm(f.app)) ||
  /^(?:calendar\.google\.com|mail\.google\.com|outlook\.live\.com|outlook\.office(?:365)?\.com)$/.test(norm(f.domain)) ||
  /^(?:meeting chat|in-call messages|team chat|calendar|inbox|direct messages)(?:$|\s[-–|])/.test(norm(f.title))

export function possibleSharedWindow(f: Pick<CoastFrame, 'app' | 'domain' | 'title'>) {
  return !!f.app && (!privateSurface(f) || isZoom(f.app) && zoomPanel(f.title))
}

const sharingIndicator = (s: string) =>
  /^(?:(?:you(?: are|'re) (?:now )?)?viewing .{1,80}(?:'s|’) (?:shared )?screen|.{1,70} (?:is presenting|is sharing (?:their|his|her|a) (?:screen|window|presentation))|.{1,70} \((?:presenting|presentation)\)|shared (?:screen|content) (?:by|from) .{1,75}|(?:screen|content) shared by .{1,70})(?:\s*[-–·|].*)?[.!]?$/i.test(s.replace(/[’‘]/g, "'"))
const viewerTitle = (s: string) => /^(?:(?:zoom|webex|teams)\s*[-–:]\s*)?(?:viewing .{1,75}'s screen|.{1,70}'s (?:shared )?screen|shared content)(?:\s*[-–|]\s*(?:zoom|webex|microsoft teams))?$/i.test(s.replace(/[’‘]/g, "'"))
const thisTab = (s: string) => /^(?:this tab is being shared (?:to|with) (?:meet\.google\.com|teams\.microsoft\.com)|sharing this tab to (?:meet\.google\.com|teams\.microsoft\.com))[.!]?$/i.test(s)
const texts = (w: WindowInfo) => (Array.isArray(w.texts) ? w.texts : []).filter((s): s is string => typeof s === 'string').map(s => s.trim()).filter(Boolean)
const sameApp = (a?: string, b?: string) => !!a && !!b && (norm(a) === norm(b) || isCallApp(a) && isCallApp(b) && norm(a).startsWith('zoom') && norm(b).startsWith('zoom'))

/** Returns only evidence from the focused window. An unavailable source is retryable, while a verified
 * frame without sharing evidence is a normal, empty result. A Zoom tab needs its layout checked next. */
export function sharedWindow(raw: string, expected: Pick<CoastFrame, 'id' | 'at'>): CoastFrame | ZoomShareTab | null {
  const row: FrameInfo = JSON.parse(raw)
  if (row?.frame_id !== expected.id || !row.timestamp || Date.parse(row.timestamp.replace(' ', 'T')) !== expected.at ||
      typeof row.application !== 'string' || !Array.isArray(row.main_windows)) throw Error('Coast frame details unavailable')
  const frame = { ...expected, app: row.application, domain: row.domain ?? undefined, title: row.title ?? '', text: '' }
  if (!possibleSharedWindow(frame)) return null
  const tab = findZoomTab(frame, row.main_windows, row.overlays ?? [])
  if (privateSurface(frame) || isZoom(frame.app) && zoomPanel(frame.title)) return tab ?? null
  const active = row.main_windows.find(w => sameApp(w.application, frame.app) && norm(w.window_title) === norm(frame.title))
  if (!active || !/^\d+(?:\.\d+)?%$/.test(active.visible ?? '') || parseFloat(active.visible!) < 95) return tab ?? null
  const boxes = texts(active)
  const overlays = row.overlays ?? []
  const nativeViewer = isCallApp(frame.app) && overlays.some(w => sameApp(w.application, frame.app) &&
    /share|viewing/i.test(w.window_title ?? '') && texts(w).some(sharingIndicator))
  const viewing = (isCallApp(frame.app) || (browser(frame.app) && callDomain(frame.domain))) &&
    (viewerTitle(frame.title) || boxes.some(sharingIndicator) || nativeViewer)
  // A presenter may have several windows open. Accept a named window only when the call toolbar names this one.
  const windowShared = !!frame.title && overlays.some(w => isCallApp(w.application) &&
    /shar/i.test(w.window_title ?? '') && texts(w).some(s => {
      const source = /^(?:you are sharing (?:the )?window|sharing window)\s*:\s*(.+)$/i.exec(s)?.[1]
      return !!source && norm(source.replace(/^[“"]|[”"]$/g, '')) === norm(frame.title)
    }))
  // For a presenter's browser, only a browser overlay explicitly identifying this tab counts.
  // A general desktop-sharing banner could refer to a different window or monitor.
  const tabShared = browser(frame.app) && overlays.some(w => sameApp(w.application, frame.app) && texts(w).some(thisTab))
  if (!viewing && !tabShared && !windowShared) return tab ?? null
  return { ...frame, text: boxes.filter(s => !sharingIndicator(s)).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1800) }
}
