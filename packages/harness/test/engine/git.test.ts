import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { HarnessInfraError } from '../../src/engine/finding.js'
import { gitIn } from '../../src/engine/git.js'

const made: string[] = []
const repo = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'harness-git-'))
  made.push(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  return dir
}
after(async () => {
  while (made.length) await rm(made.pop()!, { recursive: true, force: true })
})

describe('gitIn', () => {
  test('input that git never reads is reported as git failing, not as a write EPIPE', async () => {
    const git = gitIn(await repo())
    // git does not know this command and exits at once, long before it could read this much from its stdin.
    const failure = await git(
      ['frobnicate'],
      'x'.repeat(16 * 1024 * 1024)
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    assert.ok(failure instanceof HarnessInfraError, String(failure))
    assert.match((failure as Error).message, /git frobnicate exited \d+/)
    assert.doesNotMatch((failure as Error).message, /EPIPE/)
  })

  test('a letter split between two reads of the output stays whole', async () => {
    const script = `process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9])), 100)`
    assert.equal(
      await gitIn(await repo(), process.execPath)(['-e', script]),
      'é'
    )
  })

  test('git that succeeds without reading its input is not an error either', async () => {
    const git = gitIn(await repo())
    // rev-parse echoes an option it does not know and exits 0 without touching stdin.
    await git(
      ['rev-parse', '--definitely-not-an-option'],
      'x'.repeat(16 * 1024 * 1024)
    )
  })

  test('input git reads is passed on, and an exit of 0 resolves with what git printed', async () => {
    const git = gitIn(await repo())
    const hash = await git(['hash-object', '--stdin'], 'hello\n')
    assert.match(hash.trim(), /^[0-9a-f]{40}$/)
  })
})
