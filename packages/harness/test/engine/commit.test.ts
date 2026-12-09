import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { commitFixes, fixCommitMessage } from '../../src/engine/commit.js'
import { HarnessInfraError } from '../../src/engine/finding.js'
import { pikkuHarnessGate, type PikkuHarnessGate } from '../../src/index.js'
import { gitIn } from '../../src/engine/git.js'
import {
  REPO_ROOT,
  removeThrowaways,
  runGate,
  testGateWire,
  throwawayRepo,
} from './test-support.js'
import { guardWrites, snapshotTree } from '../../src/engine/write-guard.js'
import { parseSilent } from './fixtures/gates.js'

after(removeThrowaways)

const ids = { changeId: 'chg_0123456789' }

/**
 * Engine order for a fixer: snapshot, run, guard, commit. Then it runs again, as the next attempt
 * would: `again` is what that run found and `changedAgain` what it changed, both empty for an
 * idempotent fixer.
 */
const runFixer = async (
  gate: PikkuHarnessGate,
  worktree: string,
  tools?: Record<string, string>
) => {
  const wire = testGateWire(
    { worktree, changeId: ids.changeId, scratch: join(REPO_ROOT, '.tmp') },
    tools
  )
  const guarded = async () => {
    const before = await snapshotTree(worktree)
    const findings = await runGate(gate, wire)
    const paths = await guardWrites({
      worktree,
      before,
      writes: gate.writes,
      gate: gate.name,
    })
    return { findings, paths }
  }
  const { findings, paths } = await guarded()
  const sha = await commitFixes({
    worktree,
    paths,
    gate: gate.name,
    message: fixCommitMessage({
      gate: gate.name,
      message: 'format sources',
      ...ids,
    }),
  })
  const next = await guarded()
  return { findings, sha, again: next.findings, changedAgain: next.paths }
}

const log = async (repo: string) =>
  (await gitIn(repo)(['log', '--format=%B%x00'])).split('\0\n').filter(Boolean)

describe('fixCommitMessage', () => {
  test('subject and Change-Id trailer', () => {
    assert.equal(
      fixCommitMessage({ gate: 'fmt', message: 'format sources', ...ids }),
      'style(fmt): format sources\n\nChange-Id: chg_0123456789\n'
    )
  })

  test('a message cannot inject a trailer of its own', () => {
    const message = fixCommitMessage({
      gate: 'fmt',
      message: 'x\n\nChange-Id: forged',
      ...ids,
    })
    assert.equal(message.split('\n')[0], 'style(fmt): x Change-Id: forged')
    assert.equal(message.match(/^Change-Id:/gm)?.length, 1)
  })
})

describe('commitFixes', () => {
  test('refuses an empty commit', async () => {
    const repo = await throwawayRepo()
    await assert.rejects(
      commitFixes({ worktree: repo, gate: 'fmt', message: 'm' }),
      (error) =>
        error instanceof HarnessInfraError && error.kind === 'empty-commit'
    )
    assert.equal((await log(repo)).length, 1)
  })

  test('a fixer run ends in one commit with the trailer', async () => {
    const repo = await throwawayRepo({ 'src/a.ts': 'export const a  =  1\n' })
    const fakeFormatter = pikkuHarnessGate({
      name: 'fakefmt',
      description: 'rewrites src/a.ts',
      failOn: 'medium',
      writes: ['**/*.{ts,tsx}'],
      func: (_services, _data, { gate }) =>
        gate.runCli(['write', 'src/a.ts', 'export const a = 1\n'], {
          binary: gate.tool('fake-cli'),
          parse: parseSilent,
        }),
    })
    const { findings, sha } = await runFixer(fakeFormatter, repo)
    assert.deepEqual(findings, [])
    const messages = await log(repo)
    assert.equal(messages.length, 2)
    assert.equal(
      messages[0],
      'style(fakefmt): format sources\n\nChange-Id: chg_0123456789\n'
    )
    const git = gitIn(repo)
    assert.equal((await git(['rev-parse', 'HEAD'])).trim(), sha)
    assert.equal(await git(['status', '--porcelain', '-uall']), '')
    assert.equal(
      (await git(['interpret-trailers', '--parse'], messages[0])).trim(),
      'Change-Id: chg_0123456789'
    )
  })

  test('run again after it committed, it returns HEAD and makes no second commit', async () => {
    const repo = await throwawayRepo({ 'src/a.ts': 'export const a  =  1\n' })
    await writeFile(join(repo, 'src/a.ts'), 'export const a = 1\n')
    const commit = { worktree: repo, gate: 'fakefmt', message: 'm' }
    const first = await commitFixes({ ...commit, paths: ['src/a.ts'] })
    const again = await commitFixes({ ...commit, paths: ['src/a.ts'] })
    assert.equal(again, first)
    assert.equal((await log(repo)).length, 2)
    await assert.rejects(
      commitFixes({ ...commit, message: 'other', paths: ['src/a.ts'] }),
      (error) =>
        error instanceof HarnessInfraError && error.kind === 'empty-commit'
    )
  })
})
