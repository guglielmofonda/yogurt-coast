import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { coastClient } from '../src/main/coastClient'

vi.mock('electron', () => ({ nativeImage: {} }))

test.runIf(process.platform === 'darwin')('reads an image exported by Coast when Yogurt has its own TMPDIR', async () => {
  const root = await mkdtemp(join(tmpdir(), 'coast-path-test-'))
  const systemTemp = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim()
  const coastTemp = join(systemTemp, 'coast-cli')
  await mkdir(coastTemp, { recursive: true, mode: 0o700 })
  const exportDir = await mkdtemp(join(coastTemp, 'yogurt-test-'))
  try {
    const job = join(root, 'job'), other = join(root, 'unrelated')
    await mkdir(job); await mkdir(other)
    vi.stubEnv('TMPDIR', root)
    vi.stubEnv('YOGURT_FAKE_COAST_FIXTURE', root)
    const cli = join(import.meta.dirname, '../e2e/fixtures/coast-cli.cjs')
    const client = coastClient(cli, job, new AbortController().signal)
    await expect(client.image(1)).resolves.toBe(join(await realpath(job), 'fixture.png'))
    await writeFile(join(root, 'image-export-dir'), exportDir)
    await expect(client.image(1)).resolves.toBe(join(await realpath(exportDir), 'fixture.png'))
    await writeFile(join(root, 'image-export-dir'), other)
    await expect(client.image(1)).rejects.toThrow('Unexpected Coast image path')
  } finally {
    vi.unstubAllEnvs()
    await rm(exportDir, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})
