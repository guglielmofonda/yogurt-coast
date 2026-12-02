import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { tabTitleApp } from './detect'

export type MeetRoom = { bundleId: string; room: string }
export type MeetPresence = MeetRoom & { state: 'active' | 'ended' | 'closed' | 'open' | 'lobby' }

/** One native reader on demand. Every response belongs to one poll. Stale or missing evidence expires. */
export function createMeetPresence(binary: () => string) {
  let worker: ReturnType<typeof start> | undefined
  let pending: ((signal?: MeetPresence) => void) | undefined
  let retryAt = 0
  function start() {
    const child = spawn(binary(), ['meet-watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const fail = () => {
      if (worker !== child) return
      worker = undefined
      retryAt = Date.now() + 5000
      pending?.()
      child.kill()
    }
    child.on('error', fail); child.on('exit', fail); child.stdin.on('error', fail)
    createInterface({ input: child.stdout }).on('line', line => {
      if (worker !== child) return
      let signal: MeetPresence | undefined
      try {
        const r = JSON.parse(line)
        if (typeof r.room === 'string' && /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(r.room)
            && typeof r.bundleId === 'string' && tabTitleApp(r.bundleId) === r.bundleId
            && ['active', 'ended', 'closed', 'open', 'lobby'].includes(r.state)) signal = r
      } catch { /* unreadable observation */ }
      pending?.(signal)
    })
    return child
  }
  return {
    async read(target?: MeetRoom): Promise<MeetPresence | undefined> {
      if (pending || Date.now() < retryAt) return undefined
      const child = worker ??= start()
      return new Promise(resolve => {
        const timeout = setTimeout(() => { this.stop(); retryAt = Date.now() + 5000 }, 2200)
        pending = value => { clearTimeout(timeout); pending = undefined; resolve(value) }
        child.stdin.write(JSON.stringify(target ? { bundleId: target.bundleId, room: target.room } : {}) + '\n')
      })
    },
    stop() {
      const old = worker
      worker = undefined; pending?.(); old?.stdin.end(); old?.kill()
    },
  }
}
