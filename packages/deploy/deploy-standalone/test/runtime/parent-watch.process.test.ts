import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { PARENT_PID_ENV } from '../../src/runtime/parent-watch.js'

const parentWatchUrl = pathToFileURL(
  fileURLToPath(new URL('../../src/runtime/parent-watch.ts', import.meta.url))
).href

/**
 * A stand-in for the compiled pikku binary: it installs the watch with its real
 * defaults, a SIGTERM handler standing in for the server's
 * `enableExitOnSignals`, and then holds the event loop open the way a
 * listening server would.
 */
const SIDECAR = `
import { watchParentProcess } from ${JSON.stringify(parentWatchUrl)}
process.once('SIGTERM', () => {
  process.stdout.write('shutdown-hooks-ran\\n', () => process.exit(0))
})
watchParentProcess({ intervalMs: 25 })
setInterval(() => {}, 1000)
console.log('sidecar-up')
`

/**
 * A sidecar whose shutdown never finishes: the SIGTERM handler swallows the
 * signal, so only the forced exit can end it.
 */
const HUNG_SIDECAR = `
import { shutDownGracefully, watchParentProcess } from ${JSON.stringify(parentWatchUrl)}
process.on('SIGTERM', () => console.log('shutdown-hung'))
watchParentProcess({
  intervalMs: 25,
  onOrphaned: shutDownGracefully({ forceExitAfterMs: 200 }),
})
setInterval(() => {}, 1000)
console.log('sidecar-up')
`

const spawnNode = (args: string[], env?: NodeJS.ProcessEnv) =>
  spawn(process.execPath, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

const waitForExit = (child: ReturnType<typeof spawn>, timeoutMs: number) =>
  new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('the sidecar was still running')),
      timeoutMs
    )
    // 'close' rather than 'exit': it waits for stdio to drain, so the output
    // a test asserts on is all there.
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })

const output = new WeakMap<ReturnType<typeof spawn>, string>()

const waitForStdout = (child: ReturnType<typeof spawn>, needle: string) =>
  new Promise<void>((resolve, reject) => {
    let seen = ''
    child.stdout?.on('data', (chunk) =>
      output.set(child, (output.get(child) ?? '') + String(chunk))
    )
    const timer = setTimeout(
      () => reject(new Error(`never printed ${needle}: ${seen}`)),
      20_000
    )
    child.stdout?.on('data', (chunk) => {
      seen += String(chunk)
      if (seen.includes(needle)) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.stderr?.on('data', (chunk) => (seen += String(chunk)))
  })

describe('a sidecar whose shell dies without cleaning up', () => {
  it('exits on its own once the watched process is gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-parent-watch-'))
    const script = join(dir, 'sidecar.mjs')
    await writeFile(script, SIDECAR, 'utf-8')

    // Stands in for the desktop shell. Killed with SIGKILL, so nothing it
    // might have done on the way out can be what stops the sidecar.
    const shell = spawnNode(['-e', 'setInterval(() => {}, 1000)'])
    const sidecar = spawnNode(['--import', 'tsx', script], {
      [PARENT_PID_ENV]: String(shell.pid),
    })

    try {
      await waitForStdout(sidecar, 'sidecar-up')
      assert.equal(sidecar.exitCode, null, 'the sidecar must start out running')

      shell.kill('SIGKILL')

      const code = await waitForExit(sidecar, 20_000)
      assert.equal(code, 0, 'an orphaned sidecar must exit cleanly')
      assert.match(
        output.get(sidecar) ?? '',
        /shutdown-hooks-ran/,
        'the server shutdown path must run, not a bare exit'
      )
    } finally {
      shell.kill('SIGKILL')
      sidecar.kill('SIGKILL')
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('is forced out when its shutdown hangs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-parent-watch-'))
    const script = join(dir, 'sidecar.mjs')
    await writeFile(script, HUNG_SIDECAR, 'utf-8')

    const shell = spawnNode(['-e', 'setInterval(() => {}, 1000)'])
    const sidecar = spawnNode(['--import', 'tsx', script], {
      [PARENT_PID_ENV]: String(shell.pid),
    })

    try {
      await waitForStdout(sidecar, 'sidecar-up')
      shell.kill('SIGKILL')

      const code = await waitForExit(sidecar, 20_000)
      assert.equal(code, 0, 'the fallback must still end the process')
      assert.match(output.get(sidecar) ?? '', /shutdown-hung/)
    } finally {
      shell.kill('SIGKILL')
      sidecar.kill('SIGKILL')
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps running when no shell pid was handed down', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-parent-watch-'))
    const script = join(dir, 'sidecar.mjs')
    await writeFile(script, SIDECAR, 'utf-8')

    const sidecar = spawnNode(['--import', 'tsx', script], {
      [PARENT_PID_ENV]: undefined,
    })

    try {
      await waitForStdout(sidecar, 'sidecar-up')
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.equal(
        sidecar.exitCode,
        null,
        'a server run from a terminal must not exit'
      )
    } finally {
      sidecar.kill('SIGKILL')
      await rm(dir, { recursive: true, force: true })
    }
  })
})
