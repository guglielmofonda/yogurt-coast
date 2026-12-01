import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, sep, extname, isAbsolute } from 'node:path'
import { readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { nativeImage } from 'electron'
import type { CoastConnection } from '../shared/types'
import { sharedWindow } from './coastSharing'
import { zoomPresentation, type PresentationFrame } from './coastZoom'
import { type CoastFrame, coastFrames, localSecond } from './coastSelection'

const exec = promisify(execFile)
export const coastCLI = '/Applications/Coast Local.app/Contents/Resources/bin/coast'

/** A bounded aggregate confirms the bridge works even on an empty library. No frame or screen text is requested. */
export async function checkCoastConnection(cli?: string): Promise<CoastConnection> {
  if (!cli) return 'missing'
  try {
    const { stdout } = await exec(cli, ['--json', 'usage', 'time', '--tr', '2000-01-01T00:00:00|2000-01-01T00:00:01'], { timeout: 4000, maxBuffer: 4096 })
    return Number.isSafeInteger(JSON.parse(stdout)?.frame_count) ? 'connected' : 'offline'
  } catch { return 'offline' }
}

// The running Coast app exports in its own macOS user temp directory, independently of Yogurt's TMPDIR.
let macExportDir: Promise<string> | undefined
function macCoastExportDir() {
  macExportDir ??= exec('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { timeout: 3_000, maxBuffer: 4096 })
    .then(async ({ stdout }) => {
      const temp = stdout.trim()
      if (!isAbsolute(temp)) throw Error('Unknown macOS user temporary directory')
      return join(await realpath(temp), 'coast-cli')
    }).catch(error => { macExportDir = undefined; throw error })
  return macExportDir
}

async function isCoastExport(file: string, jobDir: string) {
  if (extname(file) !== '.png') return false
  const inside = (dir: string) => file.startsWith(dir + sep)
  if (inside(await realpath(jobDir)) || inside(join(await realpath(tmpdir()), 'coast-cli'))) return true
  return process.platform === 'darwin' && inside(await macCoastExportDir())
}

export function coastClient(cli: string, temp: string, signal: AbortSignal) {
  const run = async (args: string[]) => (await exec(cli, args, { signal, timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
    env: { HOME: process.env.HOME, PATH: process.env.PATH, LANG: process.env.LANG, TZ: process.env.TZ, TMPDIR: temp + sep,
      ...(cli === coastCLI ? {} : { YOGURT_FAKE_COAST_FIXTURE: process.env.YOGURT_FAKE_COAST_FIXTURE }) } })).stdout
  return {
    async frames(from: number, to: number) {
      const raw = await run(['--json', 'query', 'cover', '--tr', localSecond(from) + '|' + localSecond(to),
        '--min-difference-text', '0', '--min-difference-seconds', '4'])
      return coastFrames(raw, from, to)
    },
    async shared(frame: Pick<CoastFrame, 'id' | 'at'>): Promise<PresentationFrame | null> {
      const match = sharedWindow(await run(['--json', 'query', 'frame', '--id', String(frame.id), '--show-ocr']), frame)
      if (!match || !('viewer' in match)) return match
      const layout = await run(['--json', 'query', 'ocrboxes', '--id', String(frame.id)])
      return zoomPresentation(match, layout)
    },
    async image(id: number, crop?: PresentationFrame['crop']) {
      // Coast's OCR boxes are desktop-relative. Only a verified presentation region uses that coordinate space.
      const out = (await run(['query', 'image', '--id', String(id), ...(crop ? [] : ['--crop'])])).trim()
      const file = await realpath(out)
      if (!await isCoastExport(file, temp)) throw Error('Unexpected Coast image path')
      const info = await stat(file)
      if (!info.isFile() || !info.size || info.size > 80 * 1024 * 1024) throw Error('Unreadable Coast image')
      if (!crop) return file
      const image = nativeImage.createFromBuffer(await readFile(file), { scaleFactor: 1 })
      const { width, height } = image.getSize(1)
      if (image.isEmpty() || crop.x < 0 || crop.y < 0 || crop.x + crop.width > width || crop.y + crop.height > height) throw Error('Invalid presentation region')
      const clipped = image.crop(crop)
      if (clipped.isEmpty()) throw Error('Invalid presentation image')
      const dest = join(temp, 'presentation-' + id + '.png')
      await writeFile(dest, clipped.toPNG(), { mode: 0o600 })
      return dest
    },
  }
}

export async function thumbnail(path: string) {
  const image = await nativeImage.createThumbnailFromPath(path, { width: 48, height: 36 })
  if (image.isEmpty()) throw Error('Unreadable screenshot')
  return image.resize({ width: 40, height: 30 }).toBitmap()
}
