import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(here, 'check-package-bin.mjs')
const SCRATCH = join(here, '..', '.tmp')

const run = (bin, extra = {}) => {
  mkdirSync(SCRATCH, { recursive: true })
  const root = mkdtempSync(join(SCRATCH, 'package-bin-'))
  try {
    const dir = join(root, 'packages', 'pkg')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: '@pikku/pkg', bin, ...extra })
    )
    return spawnSync('node', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, PIKKU_GUARD_ROOT: root },
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('accepts bin targets written the way npm stores them', () => {
  assert.equal(run({ x: 'bin/x.mjs' }).status, 0)
  assert.equal(run('dist/index.js').status, 0)
})

test('rejects a "./" prefixed bin target', () => {
  const result = run({ x: './bin/x.mjs' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /should be "bin\/x\.mjs"/)
})

test('rejects a "./" prefixed string bin', () => {
  assert.equal(run('./dist/index.js').status, 1)
})

test('rejects a target that escapes the package', () => {
  assert.equal(run({ x: '../x.mjs' }).status, 1)
})

test('ignores private packages', () => {
  assert.equal(run({ x: './bin/x.mjs' }, { private: true }).status, 0)
})
