import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { assertKnownConfigKeys } from '../../src/utils/config-keys.js'

describe('assertKnownConfigKeys: a workflows block', () => {
  test('is refused at the top level, because nothing reads it', () => {
    assert.throws(
      () =>
        assertKnownConfigKeys(
          { workflows: { orchestratorQueue: 'q' } },
          'pikku.config.json'
        ),
      /workflows .*not read by anything.*config\.workflow/
    )
  })

  test('is refused under a backend, and no longer points at the top-level block', () => {
    assert.throws(
      () =>
        assertKnownConfigKeys(
          { backends: { api: { workflows: { workerQueue: 'q' } } } },
          'pikku.config.json'
        ),
      /backends\.api\.workflows .*not read by anything.*config\.workflow/
    )
  })
})

test('accepts scaffold.flow and explains how to migrate scaffold.graph', () => {
  assertKnownConfigKeys({ scaffold: { flow: true } }, 'pikku.config.json')
  assert.throws(
    () =>
      assertKnownConfigKeys({ scaffold: { graph: true } }, 'pikku.config.json'),
    /scaffold\.graph .*moved to scaffold\.flow/
  )
})
