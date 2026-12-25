import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import type { CoreSingletonServices } from '@pikku/core/types'
import { createMessaging, createTextProvider } from '@pikku/core/messaging'
import {
  clearPikkuRuntimeState,
  setTestMessagingProviders,
} from '../src/runtime-state.js'
import { addFeature, getFeatures } from '../src/scenario/feature.js'

const services = { marker: true } as unknown as CoreSingletonServices

describe('clearPikkuRuntimeState', () => {
  const original = process.env.NODE_ENV

  afterEach(() => {
    if (original === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = original
    resetPikkuState()
  })

  test('forgets the singleton services when NODE_ENV is test', () => {
    process.env.NODE_ENV = 'test'
    pikkuState(null, 'package', 'singletonServices', services)

    clearPikkuRuntimeState()

    assert.equal(pikkuState(null, 'package', 'singletonServices'), null)
  })

  test('forgets the scenario features, which resetPikkuState does not reach', () => {
    process.env.NODE_ENV = 'test'
    addFeature('checkout', { name: 'Checkout', scenarios: [] })
    resetPikkuState()
    assert.equal(getFeatures(null).size, 1)

    clearPikkuRuntimeState()

    assert.equal(getFeatures(null).size, 0)
  })

  test('refuses to run outside a test environment', () => {
    process.env.NODE_ENV = 'production'
    pikkuState(null, 'package', 'singletonServices', services)
    const errors: unknown[][] = []
    const logError = console.error
    console.error = (...args: unknown[]) => errors.push(args)

    try {
      clearPikkuRuntimeState()
    } finally {
      console.error = logError
    }

    assert.equal(pikkuState(null, 'package', 'singletonServices'), services)
    assert.equal(errors.length, 1)
  })
})

test('messaging fixtures replace the provider map and restore it after the test', async (t) => {
  const prior = pikkuState(null, 'messaging', 'providers')
  const sender = createMessaging()
  const chat = createTextProvider({
    destination: String,
    send: async () => ({ reference: 'test' }),
  })
  await t.test(
    'a previously constructed sender sees only the fixture',
    (fixture) => {
      setTestMessagingProviders(fixture, { chat })
      assert.deepEqual([...sender.catalog().providers], [['chat', chat]])
      assert.notEqual(pikkuState(null, 'messaging', 'providers'), prior)
    }
  )
  assert.equal(pikkuState(null, 'messaging', 'providers'), prior)
  assert.deepEqual(sender.catalog().providers, prior)
})
