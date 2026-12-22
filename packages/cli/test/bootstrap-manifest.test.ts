import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(
  new URL('../scripts/bootstrap-manifest.mjs', import.meta.url)
)

function manifest(version: string, core = '') {
  return JSON.parse(
    execFileSync('node', [script, version, core], { encoding: 'utf8' })
  )
}

test('the last pre-messaging CLI bootstraps with its matching inspectors', () => {
  const { dependencies, overrides } = manifest('0.12.231')
  assert.deepEqual(dependencies, { '@pikku/cli': '0.12.231' })
  assert.deepEqual(overrides, {
    '@pikku/inspector': '0.12.133',
    '@pikku/inspector-rs': '0.12.7',
  })
})

test('the next release uses its own inspectors and still accepts a core override', () => {
  assert.deepEqual(manifest('0.12.232').overrides, {})
  assert.deepEqual(manifest('0.12.232', '0.12.174').overrides, {
    '@pikku/core': '0.12.174',
  })
})
