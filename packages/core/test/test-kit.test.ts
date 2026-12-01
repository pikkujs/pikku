import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import * as testKit from '../src/test-kit.js'

const packageJson = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../package.json'),
    'utf-8'
  )
)

describe('the internal test kit', () => {
  test('exports exactly the internals @pikku/test needs', () => {
    assert.deepEqual(Object.keys(testKit).sort(), [
      'QUEUE_IDENTITY_SECRET_NAME',
      'SPAN_LIMITS',
      'WorkflowStepNameNotString',
      'clearRuntimeCaches',
      'nowUnixNano',
      'redactSpanError',
      'setBoundedAttribute',
      'signQueueIdentity',
      'stableStringify',
    ])
  })

  test('is published on an internal subpath, so it is outside the public surface', () => {
    assert.equal(
      packageJson.exports['./internal/test-kit'],
      './dist/test-kit.js'
    )
  })

  test('core no longer exports the old testing subpaths', () => {
    assert.equal(packageJson.exports['./testing'], undefined)
    assert.equal(packageJson.exports['./telemetry-store/testing'], undefined)
  })
})
