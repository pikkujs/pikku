import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { describeBuildFailure } from '../../src/deploy/build-pipeline.js'

const clean = {
  bundleErrors: [],
  codegenErrors: [],
  unroutedWirings: [],
  unservedMessaging: [],
}

describe('describeBuildFailure', () => {
  test('a complete build is not a failure', () => {
    assert.equal(describeBuildFailure(clean), null)
  })

  test('names each messaging registration no unit serves, with its route', () => {
    const message = describeBuildFailure({
      ...clean,
      unservedMessaging: [
        { name: 'chat', type: 'websocket', route: '/chat' },
        { name: 'discord', type: 'listener' },
      ],
    })
    assert.match(message ?? '', /2 messaging registrations/)
    assert.match(message ?? '', /chat \(websocket \/chat\)/)
    assert.match(message ?? '', /discord \(listener\)/)
  })
})
