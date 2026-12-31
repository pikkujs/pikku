import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pikkuHarness, pikkuHarnessGate } from '../../src/index.js'
import { runHarness, type RunHarnessOptions } from '../../src/engine/engine.js'
import { harnessRun } from './test-support.js'

const harness = pikkuHarness({
  name: 'general',
  description: 'Explore a request',
  agent: { model: 'default', skills: [] },
  assets: { accepts: ['*/*'] },
  gates: [],
})
const options = {
  workspace: 'isolated',
  harness,
  gitBinary: '/missing-git',
  base: '',
  services: {},
  agent: async () => ({ outcome: 'done' as const }),
  markDone: async () => {},
} as const

test('an isolated run completes without Git, commits or domain gates', async () => {
  let published = 0
  const result = await harnessRun({
    ...options,
    worktree: 'unused',
    markDone: async () => {
      published++
    },
  })
  assert.equal(result.status, 'done')
  assert.equal(published, 1)
})

test('an isolated verifier can reject the first attempt and see revised output before publication', async (t) => {
  const worktree = await mkdtemp(join(tmpdir(), 'harness-check-'))
  t.after(() => rm(worktree, { recursive: true, force: true }))
  const events: string[] = []
  const check = pikkuHarnessGate({
    name: 'check',
    description: 'Check output',
    failOn: 'high',
    writes: [],
    func: async (_services, _input, { gate }) => {
      events.push('gate' + gate.attempt)
      return gate.attempt === 1
        ? [
            {
              severity: 'high' as const,
              rule: 'dimensions',
              message: 'wrong size',
            },
          ]
        : []
    },
  })
  const result = await harnessRun({
    ...options,
    worktree,
    harness: { ...harness, gates: [check] },
    agent: async ({ attempt, feedback }) => {
      events.push('agent' + attempt)
      if (attempt === 2) assert.match(feedback!, /wrong size/)
      return { outcome: 'done' }
    },
    markDone: async () => {
      events.push('publish')
    },
  })
  assert.equal(result.status, 'done')
  assert.deepEqual(events, ['agent1', 'gate1', 'agent2', 'gate2', 'publish'])
})

test('isolated mode cannot silently skip Git write restrictions or fixers', async () => {
  const fixer = pikkuHarnessGate({
    name: 'fix',
    description: 'Fix source',
    failOn: 'high',
    writes: ['**'],
    func: async () => [],
  })
  for (const special of [
    { writes: ['**'] },
    { writes: [] },
    { gates: [fixer] },
  ]) {
    await assert.rejects(
      runHarness({
        ...options,
        worktree: 'unused',
        harness: { ...harness, ...special },
        workflow: {} as RunHarnessOptions['workflow'],
      }),
      /isolated harness/
    )
  }
})
