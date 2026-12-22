import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { wireMessaging } from '../../../src/wirings/messaging/messaging-runner.js'

const wireWebsocketMessaging = (name: string) => {
  resetPikkuState()
  wireMessaging({
    name,
    type: 'websocket',
    route: `/${name}`,
    adapter: { name: 'test', parse: () => null, send: async () => {} },
    func: { func: async () => undefined },
  } as any)
  return pikkuState(null, 'channel', 'meta')[name]!
}

describe('a messaging-wired websocket channel writes complete channel meta', () => {
  test('the fields every channel reader indexes are present', () => {
    const meta = wireWebsocketMessaging('chatMessaging')

    // channel-handler.ts indexes messageWirings without a guard, and the
    // serverless and local runners read disconnect directly.
    assert.deepEqual(
      meta.messageWirings,
      {},
      'messageWirings must be an object — channel-handler indexes it unguarded'
    )
    assert.equal(meta.disconnect, null)
    assert.equal(meta.input, null)
  })

  test('it is marked as messaging-wired', () => {
    assert.equal(wireWebsocketMessaging('flagged').messaging, true)
  })

  test('connect and message point at the generated handlers', () => {
    const meta = wireWebsocketMessaging('handlers')

    assert.equal(meta.connect?.pikkuFuncId, 'messaging__handlers__connect')
    assert.equal(meta.message?.pikkuFuncId, 'messaging__handlers__message')
  })
})
