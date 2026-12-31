import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  bunMissingMessage,
  bunTooOldMessage,
  decideRuntime,
} from '../../src/utils/runtime-check.js'

describe('decideRuntime', () => {
  test('bun 1.5 and later run the CLI, canaries included', () => {
    for (const bunVersion of ['1.5.0', '1.10.2', '2.0.0', '1.5.0-canary.3']) {
      assert.deepEqual(
        decideRuntime({ bunVersion, reexecuted: false }),
        { action: 'run' },
        bunVersion
      )
    }
  })

  test('an older bun is refused, and told how to upgrade', () => {
    assert.deepEqual(decideRuntime({ bunVersion: '1.4.9', reexecuted: true }), {
      action: 'refuse',
      message: bunTooOldMessage('1.4.9'),
    })
    assert.match(bunTooOldMessage('1.4.9'), /Bun 1\.4\.9.*bun upgrade/)
  })

  test('node hands over to bun', () => {
    assert.deepEqual(decideRuntime({ reexecuted: false }), {
      action: 'reexec-bun',
    })
  })

  test('a re-executed child that is still not bun is refused, not looped', () => {
    assert.deepEqual(decideRuntime({ reexecuted: true }), {
      action: 'refuse',
      message: bunMissingMessage(),
    })
    assert.match(bunMissingMessage(), /https:\/\/bun\.sh/)
  })
})
