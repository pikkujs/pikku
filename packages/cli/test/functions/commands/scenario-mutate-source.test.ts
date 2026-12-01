import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import {
  LOCK_FILE,
  RECOVERY_FILE,
  createSourceGuard,
} from '../../../src/functions/commands/scenario-mutate-source.js'

/** A pid no process has: above the largest Linux and macOS hand out. */
const DEAD_PID = 2 ** 30

describe('scenario mutate source guard', () => {
  let dir: string
  const read = () => readFileSync(join(dir, 'a.ts'), 'utf8')
  const write = (content: string) => writeFileSync(join(dir, 'a.ts'), content)
  const saved = () => existsSync(join(dir, RECOVERY_FILE))
  const leftBehind = (pid = DEAD_PID) =>
    writeFileSync(
      join(dir, RECOVERY_FILE),
      JSON.stringify({ pid, file: 'a.ts', original: 'a', mutated: 'b' })
    )

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mutate-guard-'))
    write('a')
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  test('applies a mutant and takes it out again', () => {
    const guard = createSourceGuard(dir)
    guard.apply('a.ts', 'a', 'b')
    assert.equal(read(), 'b')
    assert.ok(saved())
    guard.restore()
    assert.equal(read(), 'a')
    assert.ok(!saved())
  })

  test('refuses to mutate a file that changed since generation', () => {
    write('edited')
    assert.throws(
      () => createSourceGuard(dir).apply('a.ts', 'a', 'b'),
      /changed while/
    )
    assert.equal(read(), 'edited')
  })

  test('leaves a file edited under a mutant, and keeps the original', () => {
    const guard = createSourceGuard(dir)
    guard.apply('a.ts', 'a', 'b')
    write('edited')
    assert.throws(() => guard.restore(), /changed while/)
    guard.restore()
    assert.equal(read(), 'edited')
    assert.ok(saved())
  })

  test('restores what a dead run left in place', () => {
    write('b')
    leftBehind()
    assert.equal(createSourceGuard(dir).recover(), 'a.ts')
    assert.equal(read(), 'a')
    assert.ok(!saved())
  })

  test('does not recover over a later edit', () => {
    write('edited')
    leftBehind()
    assert.throws(() => createSourceGuard(dir).recover(), /has changed since/)
    assert.equal(read(), 'edited')
    assert.ok(saved())
  })

  test('a project belongs to one run at a time', () => {
    // Another live process: the parent of this one.
    writeFileSync(join(dir, LOCK_FILE), String(process.ppid))
    assert.throws(() => createSourceGuard(dir).claim(), /Another/)
    rmSync(join(dir, LOCK_FILE))
    const guard = createSourceGuard(dir)
    guard.claim()
    guard.release()
    assert.ok(!existsSync(join(dir, LOCK_FILE)))
  })

  test('a lock left by a dead run is taken over', () => {
    writeFileSync(join(dir, LOCK_FILE), String(DEAD_PID))
    createSourceGuard(dir).claim()
    assert.equal(
      readFileSync(join(dir, LOCK_FILE), 'utf8'),
      String(process.pid)
    )
  })

  test('does not touch the file of a run that is still going', () => {
    write('b')
    leftBehind(process.ppid)
    assert.throws(() => createSourceGuard(dir).recover(), /Another/)
    assert.equal(read(), 'b')
  })
})
