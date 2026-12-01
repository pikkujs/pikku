import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import type { CoreSingletonServices } from '@pikku/core/types'
import { clearPikkuRuntimeState } from '../src/runtime-state.js'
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
