import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { pikkuHarnessGate } from '../../src/index.js'
import {
  groupAlive,
  isAlive,
  processStartTime,
  stopGroup,
  writeLock,
} from '../../src/engine/process-group.js'
import { runCli } from '../../src/engine/run-cli.js'
import { runGateOnce } from '../../src/engine/engine.js'
import { createGateWire, toolLocksIn } from '../../src/engine/gate.js'
import {
  FAKE_CLI,
  REPO_ROOT,
  removeThrowaways,
  throwawayRepo,
} from './test-support.js'
import { parseReport } from './fixtures/gates.js'

after(removeThrowaways)

describe('the gate wire', () => {
  test('reports duration and exit code through the gate wire', async () => {
    const runs: { durationMs: number; exitCode: number | null }[] = []
    const wire = createGateWire(
      {
        worktree: REPO_ROOT,
        base: 'main',
        attempt: 1,
        changeId: 'c1',
        input: undefined,
        scratch: REPO_ROOT,
      },
      {},
      (record) => runs.push(record)
    )
    await wire.runCli(['clean'], { binary: FAKE_CLI, parse: parseReport })
    assert.equal(runs.length, 1)
    assert.equal(runs[0]!.exitCode, 0)
    assert.ok(runs[0]!.durationMs >= 0)
  })
})

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

const until = async (check: () => Promise<boolean>, what: string) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await pause(50)
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** A detached group like a tool a killed server left behind: a leader and one child. */
const leftover = async () => {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); setInterval(() => {}, 1000)",
    ],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  const pid = child.pid!
  await pause(200)
  return { pid, startTime: (await processStartTime(pid))! }
}

/** A gate that starts no tool, run once in `scratch`. */
const runToolless = (scratch: string) =>
  runGateOnce(
    pikkuHarnessGate({
      name: 'toolless',
      description: 'Finds nothing',
      failOn: 'high',
      writes: [],
      func: async () => [],
    }),
    {
      worktree: REPO_ROOT,
      base: 'HEAD',
      attempt: 1,
      changeId: 'chg_test',
      input: undefined,
      scratch,
    },
    { services: {}, tools: {} }
  )

describe('gate tools left by a killed server', () => {
  test('a tool left running by a killed server is stopped before its gate runs again, even a run that starts no tool', async () => {
    const scratch = await throwawayRepo()
    const lockDir = toolLocksIn(scratch)
    await mkdir(lockDir, { recursive: true })
    const orphan = await leftover()
    try {
      await writeLock(join(lockDir, `${orphan.pid}.lock`), {
        pid: orphan.pid,
        pgid: orphan.pid,
        startTime: orphan.startTime,
        tool: FAKE_CLI,
        startedAt: new Date().toISOString(),
      })
      assert.deepEqual(await runToolless(scratch), [])
      assert.equal(groupAlive(orphan.pid), false)
      assert.deepEqual(await readdir(lockDir), [])
    } finally {
      await stopGroup(orphan.pid, 100)
    }
  })

  test('a lock whose pid now has another start time is a reused pid: removed, nothing killed', async () => {
    const scratch = await throwawayRepo()
    const lockDir = toolLocksIn(scratch)
    await mkdir(lockDir, { recursive: true })
    const other = await leftover()
    try {
      await writeLock(join(lockDir, `${other.pid}.lock`), {
        pid: other.pid,
        pgid: other.pid,
        startTime: `${Number(other.startTime) - 1}`,
        tool: FAKE_CLI,
        startedAt: new Date().toISOString(),
      })
      assert.deepEqual(await runToolless(scratch), [])
      assert.ok(await isAlive(other.pid))
      assert.ok(groupAlive(other.pid))
      assert.deepEqual(await readdir(lockDir), [])
    } finally {
      await stopGroup(other.pid, 100)
    }
  })

  test('a tool this process is running is not taken for an orphan', async () => {
    const scratch = await throwawayRepo()
    const lockDir = toolLocksIn(scratch)
    const first = runCli(['sleep', '1500'], {
      cwd: REPO_ROOT,
      binary: FAKE_CLI,
      parse: () => [],
      lockDir,
    })
    await until(
      async () => (await readdir(lockDir).catch(() => [])).length === 1,
      'the first lock'
    )
    assert.deepEqual(await runToolless(scratch), [])
    assert.deepEqual(await first, [])
  })
})
