import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, mkdtemp, open, readFile, realpath, rm, stat } from 'node:fs/promises'
import { nativeImage } from 'electron'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { CoastIssue, CoastPreviewSize, CoastView } from '../shared/types'
import { isId } from './ipcArgs'
import type { Store } from './store'
import type { Queue } from './notes/queue'
import type { NotesModel } from './notes/model'
import { matchSummaryImages } from './summaryImages'
import { possibleSharedWindow } from './coastSharing'
import { coastClient, thumbnail } from './coastClient'
import { chooseScreens, differentText, distinctResourceViews, distinctSharedViews, pixelChange, type Candidate, type Screen } from './coastSelection'

type Span = [number, number]
const fileName = /^\d{10,14}-[1-9]\d{0,15}\.png$/
const windowMs = 80_000
const fileOf = (f: { at: number; id: number }) => `${f.at}-${f.id}.png`

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const previewSizes = { thumbnail: 512, preview: 1024 } satisfies Record<CoastPreviewSize, number>

async function readPreview(path: string, longestSide: number): Promise<Buffer | null> {
  const header = Buffer.alloc(24)
  const handle = await open(path, 'r')
  try {
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead !== header.length || !header.subarray(0, 8).equals(pngSignature) || header.toString('ascii', 12, 16) !== 'IHDR') return null
  } finally { await handle.close() }

  const width = header.readUInt32BE(16), height = header.readUInt32BE(20)
  if (!width || !height) return null
  const ratio = Math.min(1, longestSide / Math.max(width, height))
  const size = { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) }
  const image = process.platform === 'linux'
    ? nativeImage.createFromBuffer(await readFile(path))
    : await nativeImage.createThumbnailFromPath(path, size)
  // On Retina, the OS can include a larger representation than requested. Encode at the gallery's pixel size.
  return image.isEmpty() ? null : image.resize(size).toJPEG(82)
}

export function createCoastScreenshots(o: {
  root: string; cli?: string; store: Store; model: Pick<NotesModel, 'llm'>; queue: Queue; changed(id: string): void
  recognize?(path: string): Promise<string>; indexed(): void
}) {
  // Jobs stay outside portable meeting backups: importing someone else's note must never query this Mac's history.
  const jobs = join(o.root, 'coast-imports')
  const jobFile = (id: string) => join(jobs, id + '.json')
  const dir = (id: string) => join(o.root, 'meetings', id, 'coast')
  const rawFiles = (id: string) => existsSync(dir(id))
    ? readdirSync(dir(id), { withFileTypes: true }).filter(f => f.isFile() && fileName.test(f.name)).map(f => f.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : []
  const files = (id: string) => {
    const reviews = o.store.screenReviews(id)
    return rawFiles(id).filter(name => reviews.get(name) !== 'hidden')
  }
  const running = new Set<string>(), failed = new Map<string, CoastIssue>()
  const unsaved = new Map<string, Span[]>()
  let live: { id: string; since: number | null; spans: Span[] } | undefined
  const eligible = (id: string) => {
    const m = o.store.meeting(id)
    return m && m.trashedAt == null && (m.state === 'stopped' || m.state === 'done') && m.endedAt != null ? m : undefined
  }
  function spans(id: string): Span[] {
    if (!existsSync(jobFile(id))) return []
    const value: unknown = JSON.parse(readFileSync(jobFile(id), 'utf8'))
    if (!Array.isArray(value) || !value.every(v => Array.isArray(v) && v.length === 2 && v.every(Number.isSafeInteger) && v[0] < v[1])) throw Error('Invalid recording windows')
    return value as Span[]
  }
  function save(id: string, pending: Span[]) {
    if (!pending.length) { rmSync(jobFile(id), { force: true }); return }
    mkdirSync(jobs, { recursive: true, mode: 0o700 })
    writeFileSync(jobFile(id) + '.tmp', JSON.stringify(pending), { mode: 0o600 })
    renameSync(jobFile(id) + '.tmp', jobFile(id))
  }
  function failedAt(id: string, stage: CoastIssue) {
    failed.set(id, stage)
    // CLI errors may contain screen text, paths or window titles. Log only the stage and meeting ID.
    console.warn('COAST', `screenshot import stopped meeting=${id} stage=${stage}`)
  }
  function flush(id: string) {
    const ranges = unsaved.get(id)
    if (!ranges) return true
    try { save(id, [...spans(id), ...ranges]); unsaved.delete(id); return true }
    catch { failedAt(id, 'save'); o.changed(id); return false }
  }
  function pause(id: string, paused: boolean, at = Date.now()) {
    if (!live || live.id !== id) return
    if (paused && live.since !== null) {
      if (at > live.since) live.spans.push([live.since, at])
      live.since = null
    } else if (!paused && live.since === null) live.since = at
  }

  async function processWindow(id: string, from: number, to: number, signal: AbortSignal, stage: (step: CoastIssue) => void, last?: Screen): Promise<Screen | undefined> {
    const m = eligible(id)
    const cli = o.cli
    if (!m || !cli || from < m.startedAt || to > m.endedAt!) throw Error('Outside the saved meeting')
    const temp = await mkdtemp(join(tmpdir(), 'yogurt-coast-'))
    try {
      const client = coastClient(cli, temp, signal)
      // Coast reports whole seconds. Drop the boundary seconds that might include time outside the recording.
      stage('frames')
      const rows = await client.frames(Math.ceil(from / 1000) * 1000, Math.floor(to / 1000) * 1000)
      stage('image')
      const existing = files(id)
      const prior = existing.filter(f => Number(f.split('-')[0]) < from).at(-1)
      let previous = last && prior === fileOf(last) ? last : undefined
      let pixels = previous?.pixels ?? (prior ? await thumbnail(await imagePath(id, prior)) : undefined)
      // After an interrupted import, recover the last saved view for comparison.
      if (prior && pixels && !previous) {
        const at = Number(prior.split('-')[0])
        if (at >= m.startedAt && at + 1000 <= m.endedAt!) {
          const row = await client.shared({ at, id: Number(prior.split('-')[1].slice(0, -4)) }).catch(() => null)
          if (row) previous = { ...row, pixels }
        }
      }
      let earlier: Candidate | undefined
      const candidates: Candidate[] = []
      for (const sampled of rows) {
        signal.throwIfAborted()
        if (!possibleSharedWindow(sampled)) continue
        stage('frames')
        const row = await client.shared(sampled)
        if (!row) continue
        stage('image')
        const path = await client.image(row.id, row.crop)
        const next = await thumbnail(path), change = pixels ? pixelChange(pixels, next) : 1
        const changedWords = earlier && (earlier.app !== row.app || earlier.domain !== row.domain || differentText(earlier.title + ' ' + earlier.text, row.title + ' ' + row.text))
        if (pixels && change < 0.075 && !changedWords) continue
        const retained = join(temp, 'candidate-' + row.id + '.png')
        await copyFile(path, retained)
        earlier = { ...row, pixels: next, change, path: retained }
        candidates.push(earlier)
        pixels = next
      }
      signal.throwIfAborted()
      const note = o.store.notes(id)
      // A resumed recording's transcript clock may differ from wall time. In that case use the meeting notes.
      const aligned = m.durationMs == null || Math.abs((m.endedAt! - m.startedAt) - m.durationMs) < 5_000
      const discussion = aligned && candidates.length ? o.store.discussionDuring(id, from - m.startedAt - 20_000, to - m.startedAt + 20_000) : undefined
      const context = { title: m.title, notes: note.mine, summary: note.enhanced, discussion }
      stage('selection')
      const picks = candidates.length ? await chooseScreens(await o.model.llm(signal), context, candidates, !!prior) : []
      const selected = distinctSharedViews(distinctResourceViews(picks, note.mine, previous), previous)
      console.info('COAST', `selection meeting=${id} sampled=${rows.length} candidates=${candidates.length} selected=${selected.length}`)
      stage('save')
      for (const f of selected) {
        signal.throwIfAborted()
        if (!eligible(id)) return
        const dest = join(dir(id), fileOf(f))
        if (existsSync(dest)) continue
        const partial = dest + '.part'
        await copyFile(f.path, partial)
        if (eligible(id) && !signal.aborted) { renameSync(partial, dest); o.store.markScreen(id, fileOf(f), 'shared') }
        else rmSync(partial, { force: true })
      }
      return selected.at(-1) ?? previous
    } finally { await rm(temp, { recursive: true, force: true }) }
  }
  async function imagePath(id: string, name: string) {
    const folder = await realpath(join(o.root, 'meetings'))
    const state = o.store.screenReviews(id).get(name)
    if (state === 'hidden') throw Error('Screenshot excluded')
    const expected = state === 'cropped' ? join(folder, id, 'coast', 'reviewed', name) : join(folder, id, 'coast', name)
    const info = await stat(expected)
    if (await realpath(expected) !== expected || !info.isFile() || info.size > 80 * 1024 * 1024) throw Error('Invalid screenshot')
    return expected
  }
  function missing(id: string) {
    if (!o.recognize) return []
    const known = new Set(o.store.screenTexts(id).map(row => row.file))
    return files(id).filter(name => !known.has(name))
  }
  async function recognizeSaved(id: string, signal: AbortSignal) {
    if (!o.recognize) return
    let indexed = false
    try {
      for (const name of missing(id)) {
        if (signal.aborted || !eligible(id)) return
        const text = await o.recognize(await imagePath(id, name))
        if (signal.aborted || !eligible(id)) return
        o.store.saveScreenText(id, name, Number(name.split('-')[0]), text)
        indexed ||= text.length > 0
      }
    } finally { if (indexed) o.indexed() }
  }
  function schedule(id: string) {
    if (running.has(id) || !eligible(id) || !flush(id)) return
    if (!(o.cli && existsSync(jobFile(id))) && !missing(id).length) return
    failed.delete(id); running.add(id); o.changed(id)
    let step: CoastIssue = 'save'
    const stage = (next: CoastIssue) => { step = next }
    void o.queue.enqueue(async signal => {
      let last: Screen | undefined
      while (!signal.aborted && eligible(id)) {
        stage('save')
        const pending = spans(id)
        if (!o.cli || !pending.length) break
        const [from, end] = pending[0]
        const to = Math.min(end, Math.floor(from / 1000) * 1000 + windowMs)
        mkdirSync(dir(id), { recursive: true, mode: 0o700 })
        if (Math.ceil(from / 1000) < Math.floor(to / 1000)) last = await processWindow(id, from, to, signal, stage, last)
        if (signal.aborted || !eligible(id)) return
        stage('save')
        const rest = spans(id).slice(1)
        save(id, to < end ? [[to, end], ...rest] : rest)
        o.changed(id)
      }
      stage('ocr')
      if (!signal.aborted && eligible(id)) await recognizeSaved(id, signal)
    }, 'screenshots', id).catch(() => { failedAt(id, step) }).finally(() => { running.delete(id); o.changed(id) })
  }
  // Review only previously attached frame IDs. A missing Coast record is retryable and keeps the old attachment.
  function review(id: string) {
    const meeting = eligible(id)
    const cli = o.cli
    if (!cli || !meeting || running.has(id) || existsSync(jobFile(id))) return
    const older = pendingReview(id, rawFiles(id))
    if (!older.length) return
    running.add(id); failed.delete(id); o.changed(id)
    let step: CoastIssue = 'review'
    void o.queue.enqueue(async signal => {
      const temp = await mkdtemp(join(tmpdir(), 'yogurt-coast-'))
      let unavailable = false
      try {
        const client = coastClient(cli, temp, signal)
        for (const name of older) {
          if (signal.aborted || !eligible(id)) return
          const [when, frameId] = name.slice(0, -4).split('-').map(Number)
          if (when < meeting.startedAt || when >= meeting.endedAt!) { unavailable = true; continue }
          try {
            const shared = await client.shared({ at: when, id: frameId })
            if (shared) {
              const cropped = await client.image(frameId, shared.crop)
              const folder = join(dir(id), 'reviewed')
              mkdirSync(folder, { recursive: true, mode: 0o700 })
              const dest = join(folder, name)
              await copyFile(cropped, dest + '.part')
              renameSync(dest + '.part', dest)
            }
            if (signal.aborted || !eligible(id)) return
            o.store.markScreen(id, name, shared ? 'cropped' : 'hidden')
          } catch { if (signal.aborted) return; unavailable = true }
        }
        if (eligible(id) && !signal.aborted) {
          o.indexed()
          step = 'ocr'
          await recognizeSaved(id, signal)
          if (unavailable) { step = 'review'; throw Error('Some Coast records unavailable') }
        }
      } finally { await rm(temp, { recursive: true, force: true }) }
    }, 'screenshots', id).catch(() => failedAt(id, step)).finally(() => { running.delete(id); o.changed(id) })
  }
  function undoReview(id: string) {
    if (running.has(id) || !eligible(id)) return
    o.store.writeAtomically(() => {
      for (const [name, state] of o.store.screenReviews(id)) if (state !== 'shared') o.store.markScreen(id, name, null)
    })
    failed.delete(id); o.changed(id); o.indexed(); schedule(id)
  }
  function pendingReview(id: string, names: string[]) {
    const current = o.store.currentScreenReviews(id)
    return names.filter(name => !current.has(name))
  }
  function view(id: string): CoastView | null {
    if (!eligible(id)) return null
    const pending = existsSync(jobFile(id))
    if (!pending && !failed.has(id) && !existsSync(dir(id))) return null
    const issue = failed.get(id)
    const names = rawFiles(id), reviewed = o.store.screenReviews(id)
    return {
      files: names.filter(name => reviewed.get(name) !== 'hidden'),
      status: running.has(id) ? 'working' : issue ? 'error' : pending ? 'retry' : 'done',
      ...(issue ? { issue } : {}),
      ...(o.cli && !pending ? { reviewable: pendingReview(id, names).length } : {}),
      canUndoReview: names.some(name => ['cropped', 'hidden'].includes(reviewed.get(name) ?? '')),
    }
  }
  return {
    start(id: string, at: number) { if (o.cli) live = { id, since: at, spans: [] } },
    pause,
    stopped(id: string, end: number) {
      if (!live || live.id !== id) return
      pause(id, true, end)
      if (live.spans.length) unsaved.set(id, [...(unsaved.get(id) ?? []), ...live.spans])
      live = undefined
      flush(id)
    },
    schedule, view, review, undoReview,
    summaryImages(id: string) {
      if (!eligible(id)) return []
      const saved = new Set(files(id))
      if (!saved.size) return []
      const summary = o.store.notes(id).enhanced
      if (!summary) return []
      return matchSummaryImages(summary, o.store.screenTexts(id).filter(row => saved.has(row.file) && row.text.trim()))
    },
    restore() {
      const ids = new Set<string>()
      if (o.cli && existsSync(jobs)) for (const f of readdirSync(jobs)) if (f.endsWith('.json')) ids.add(f.slice(0, -5))
      const meetings = join(o.root, 'meetings')
      if (o.recognize && existsSync(meetings)) {
        for (const entry of readdirSync(meetings, { withFileTypes: true })) {
          if (entry.isDirectory() && existsSync(dir(entry.name))) ids.add(entry.name)
        }
      }
      for (const id of ids) if (isId(id)) schedule(id)
    },
    forget(id: string) { unsaved.delete(id); failed.delete(id); rmSync(jobFile(id), { force: true }) },
    async image(id: string, name: unknown, size?: CoastPreviewSize) {
      if (!eligible(id) || typeof name !== 'string' || !fileName.test(name)) return null
      try {
        const state = o.store.screenReviews(id).get(name)
        const stillVisible = () => eligible(id) && o.store.screenReviews(id).get(name) === state
        const path = await imagePath(id, name)
        if (size) {
          const preview = await readPreview(path, previewSizes[size])
          return preview && stillVisible() ? 'data:image/jpeg;base64,' + preview.toString('base64') : null
        }
        const png = await readFile(path)
        if (!stillVisible() || !png.subarray(0, pngSignature.length).equals(pngSignature)) return null
        return 'data:image/png;base64,' + png.toString('base64')
      } catch { return null }
    },
  }
}
