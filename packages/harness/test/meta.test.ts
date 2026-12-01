import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { isHarnessFunction } from '../src/index.js'

describe('isHarnessFunction', () => {
  test('is true only for function meta the inspector marked as a gate', () => {
    assert.equal(isHarnessFunction({ harness: true, failOn: 'high' }), true)
    assert.equal(isHarnessFunction({ harness: false }), false)
    assert.equal(isHarnessFunction({ scenario: true }), false)
    assert.equal(isHarnessFunction(undefined), false)
  })
})
