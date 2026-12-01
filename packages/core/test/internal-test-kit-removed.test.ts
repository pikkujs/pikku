import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf-8')
)

describe('core keeps no test-only door', () => {
  test('exports neither the old testing subpaths nor ./internal/test-kit', () => {
    for (const subpath of [
      './testing',
      './telemetry-store/testing',
      './internal/test-kit',
    ]) {
      assert.equal(packageJson.exports[subpath], undefined, subpath)
    }
  })

  test('has no test-kit module', () => {
    assert.equal(existsSync(join(root, 'src/test-kit.ts')), false)
  })
})
