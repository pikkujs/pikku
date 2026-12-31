import assert from 'node:assert/strict'
import { readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { commitFixes } from '../../src/engine/commit.js'
import { runGateOnce } from '../../src/engine/engine.js'
import { failingKey } from '../../src/engine/feedback.js'
import { HarnessInfraError } from '../../src/engine/finding.js'
import { gitIn } from '../../src/engine/git.js'
import { providerRefusalOf } from '../../src/engine/provider-limit.js'
import {
  guardWrites,
  headOf,
  snapshotTree,
} from '../../src/engine/write-guard.js'
import { pikkuHarnessGate } from '../../src/index.js'
import { harnessEpoch } from '../../src/pi/epoch.js'
import { removeThrowaways, throwawayRepo } from './test-support.js'

after(removeThrowaways)

const subjects = async (repo: string) =>
  (await gitIn(repo)(['log', '--format=%s'])).trim().split('\n')

const changed = async (repo: string) =>
  (await gitIn(repo)(['show', '--name-only', '--no-renames', '--format=']))
    .trim()
    .split('\n')
    .sort()

const fix = (worktree: string, paths: string[]) =>
  commitFixes({ worktree, paths, gate: 'fmt', message: 'style(fmt): fix\n' })

describe('commitFixes', () => {
  test('a replay of a commit that deleted a file returns HEAD', async () => {
    const repo = await throwawayRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    await rm(join(repo, 'a.txt'))
    const sha = await fix(repo, ['a.txt'])
    assert.equal(await fix(repo, ['a.txt']), sha)
  })

  test('commits only the given paths, a staged rename included, and leaves other staged files', async () => {
    const repo = await throwawayRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    await writeFile(join(repo, 'other.txt'), 'staged by someone else\n')
    await gitIn(repo)(['add', 'other.txt'])
    await gitIn(repo)(['mv', 'a.txt', 'c.txt'])
    await fix(repo, ['a.txt', 'c.txt'])
    assert.deepEqual(await changed(repo), ['a.txt', 'c.txt'])
    assert.equal(
      (await gitIn(repo)(['diff', '--cached', '--name-only'])).trim(),
      'other.txt'
    )
    assert.equal((await subjects(repo))[0], 'style(fmt): fix')
  })
})

describe('write guard', () => {
  test('a gate that commits is refused though the tree is clean before and after', async () => {
    const repo = await throwawayRepo({ 'a.txt': 'a\n' })
    const before = await snapshotTree(repo)
    const head = await headOf(repo)
    await writeFile(join(repo, 'a.txt'), 'changed\n')
    await gitIn(repo)(['commit', '-q', '-am', 'sneaky'])
    await assert.rejects(
      guardWrites({ worktree: repo, before, head, writes: [], gate: 'x' }),
      (error: unknown) =>
        error instanceof HarnessInfraError && /moved HEAD/.test(error.message)
    )
  })
})

describe('a stopped gate', () => {
  test('one that answers the abort with no findings has not passed', async () => {
    const repo = await throwawayRepo()
    const stop = new AbortController()
    const gate = pikkuHarnessGate({
      name: 'quiet',
      description: 'returns nothing once stopped',
      failOn: 'high',
      writes: [],
      func: async () => {
        stop.abort()
        return []
      },
    })
    await assert.rejects(
      runGateOnce(
        gate,
        {
          worktree: repo,
          base: 'main',
          attempt: 1,
          changeId: 'c',
          input: undefined,
          scratch: join(repo, '.git', 'scratch'),
        },
        { services: {}, tools: {}, stop: stop.signal }
      ),
      (error: unknown) =>
        error instanceof HarnessInfraError && error.kind === 'aborted'
    )
  })
})

describe('verdicts about failures', () => {
  test('the same finding from another gate is another failing set', () => {
    const findings = [{ severity: 'high' as const, message: 'x' }]
    assert.notEqual(
      failingKey([{ gate: 'a', findings }]),
      failingKey([{ gate: 'b', findings }])
    )
  })

  test('the word billing alone is no quota refusal', () => {
    assert.equal(
      providerRefusalOf('billing.test.ts: assertion failed'),
      undefined
    )
    assert.equal(
      providerRefusalOf('billing_hard_limit reached'),
      'provider-quota'
    )
    assert.equal(
      providerRefusalOf('Please check your billing details'),
      'provider-quota'
    )
  })
})

describe('harnessEpoch', () => {
  test('calls at the same time agree and leave no draft behind', async () => {
    const repo = await throwawayRepo()
    const epochs = await Promise.all(
      Array.from({ length: 8 }, () => harnessEpoch(repo))
    )
    assert.equal(new Set(epochs).size, 1)
    assert.deepEqual(await readdir(join(repo, '.git', 'pikku-harness')), [
      'epoch',
    ])
  })
})
