import assert from 'node:assert'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  CODEGEN_LOCK_PARENT_ENV,
  withCodegenLock,
} from '../../src/utils/codegen-lock.js'

const logger = { info() {} } as any

const scratch = join(import.meta.dirname, '..', '..', '.tmp', 'codegen-lock')
after(() => rmSync(scratch, { recursive: true, force: true }))

let dirs = 0
const outDir = () => join(scratch, `project-${process.pid}-${dirs++}`, '.pikku')

const lockOf = (dir: string) =>
  join(
    dirname(dir),
    '.tmp',
    `pikku-all-${createHash('sha256').update(dir).digest('hex').slice(0, 16)}.lock`
  )

const holdLock = (dir: string, pid: number | undefined) => {
  mkdirSync(dirname(lockOf(dir)), { recursive: true })
  writeFileSync(lockOf(dir), String(pid))
}

const sleeper = () =>
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
    stdio: 'ignore',
  })

test('the lock is gone afterwards, even when the work throws', async () => {
  const dir = outDir()
  await assert.rejects(
    withCodegenLock(logger, dir, async () => {
      assert.equal(existsSync(lockOf(dir)), true)
      throw new Error('boom')
    })
  )
  assert.equal(existsSync(lockOf(dir)), false)
})

test('a nested run in the holder does not wait for itself', async () => {
  const dir = outDir()
  await withCodegenLock(logger, dir, async (ownsLock) => {
    assert.equal(ownsLock, true)
    await withCodegenLock(logger, dir, async (nestedOwner) => {
      assert.equal(nestedOwner, false)
    })
  })
})

test('a live holder is waited for, a dead one is not', async () => {
  const dir = outDir()
  const holder = sleeper()
  holdLock(dir, holder.pid)
  const order: string[] = []
  const run = withCodegenLock(logger, dir, async () => {
    order.push('ran')
  })
  await sleep(500)
  assert.deepEqual(order, [])
  holder.kill('SIGKILL')
  await run
  assert.deepEqual(order, ['ran'])
})

test(
  'a killed holder its parent never reaps is not waited for',
  { skip: process.platform === 'win32' },
  async () => {
    const dir = outDir()
    // `exec` turns the shell into a `sleep`, which never waits on its child.
    const parent = spawn('sh', ['-c', 'sleep 60 & echo $!; exec sleep 60'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    try {
      const pid = Number(
        await new Promise((resolve) => parent.stdout.once('data', resolve))
      )
      await sleep(200)
      process.kill(pid, 'SIGKILL')
      holdLock(dir, pid)
      const ran = await Promise.race([
        withCodegenLock(logger, dir, async () => true),
        sleep(3000).then(() => false),
      ])
      assert.equal(ran, true)
    } finally {
      parent.kill('SIGKILL')
      rmSync(lockOf(dir), { force: true })
    }
  }
)

test('other output directories do not wait', async () => {
  const dir = outDir()
  const holder = sleeper()
  holdLock(dir, holder.pid)
  await withCodegenLock(logger, outDir(), async () => {})
  holder.kill('SIGKILL')
  await withCodegenLock(logger, dir, async () => {})
})

test('a pass its parent run started works inside the parent lock instead of waiting on it', async () => {
  const dir = outDir()
  const parent = sleeper()
  holdLock(dir, parent.pid)
  process.env[CODEGEN_LOCK_PARENT_ENV] = String(parent.pid)
  try {
    const ran = await Promise.race([
      withCodegenLock(logger, dir, async () => true),
      sleep(2000).then(() => false),
    ])
    assert.equal(ran, true)
    // The lock is the parent's: the pass leaves it in place.
    assert.equal(existsSync(lockOf(dir)), true)
  } finally {
    delete process.env[CODEGEN_LOCK_PARENT_ENV]
    parent.kill()
  }
})
