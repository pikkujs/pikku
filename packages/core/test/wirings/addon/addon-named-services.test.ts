import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'

const NAMED_PROVIDER = Symbol.for('pikku.namedProvider')

/** A provider whose methods and optional property need their own receiver. */
class Provider {
  #stored = 'stored'
  get temporal() {
    return { read: () => this.#stored }
  }
  latest() {
    return this.#stored
  }
}

/** What an app's generated wiring makes of a provider. */
const appRegistry = (provider: Provider) => ({
  [NAMED_PROVIDER]: provider,
  latest: provider.latest.bind(provider),
  health: 'the app’s own definition',
})

const addon = (
  name: string,
  service: 'graph' | 'timeSeries',
  factory = false
) => {
  pikkuState(name, 'package', 'bindNamedServices', {
    [service]: async (provider: Provider) => ({ [name]: { provider } }),
  })
  if (factory) {
    pikkuState(name, 'package', 'factories', {
      createSingletonServices: async (_config: any, existing: any) => ({
        ...existing,
      }),
    })
  }
}

const reach = (name: string, parent: object): Promise<any> =>
  getOrCreatePackageSingletonServices(name, {
    logger: console,
    ...parent,
  } as any)

for (const factory of [false, true]) {
  describe(`named services in an addon ${factory ? 'with' : 'without'} a factory`, () => {
    beforeEach(() => resetPikkuState())

    test('show the addon its own definitions and the whole provider', async () => {
      const provider = new Provider()
      addon('vitals', 'timeSeries', factory)
      const { timeSeries } = await reach('vitals', {
        timeSeries: appRegistry(provider),
      })
      assert.equal(timeSeries.vitals.provider, provider)
      assert.equal(timeSeries.health, undefined)
      assert.equal(timeSeries.latest(), 'stored')
      assert.equal(timeSeries.temporal.read(), 'stored')
    })

    test('use the app’s provider when the caller has none', async () => {
      const provider = new Provider()
      pikkuState(null, 'package', 'singletonServices', {
        logger: console,
        timeSeries: appRegistry(provider),
      } as any)
      addon('second', 'timeSeries', factory)
      const throughAnother = await reach('second', {})
      assert.equal(throughAnother.timeSeries.second.provider, provider)
      const fromApp = await reach('second', {
        timeSeries: appRegistry(provider),
      })
      assert.equal(fromApp.timeSeries, throughAnother.timeSeries)
    })

    test('refuse to start without a provider, and keep nothing', async () => {
      addon('vitals', 'timeSeries', factory)
      await assert.rejects(reach('vitals', {}), {
        message: 'Named time series require a timeSeries service',
      })
      const provider = new Provider()
      const { timeSeries } = await reach('vitals', { timeSeries: provider })
      assert.equal(timeSeries.vitals.provider, provider)
    })
  })
}

describe('named graphs in an addon', () => {
  beforeEach(() => resetPikkuState())

  test('are bound like time series, keeping optional members', async () => {
    const provider = new Provider()
    addon('care', 'graph')
    const { graph } = await reach('care', { graph: appRegistry(provider) })
    assert.equal(graph.care.provider, provider)
    assert.equal(graph.health, undefined)
    assert.equal(graph.temporal.read(), 'stored')
  })

  test('refuse to start without a provider', async () => {
    addon('care', 'graph')
    await assert.rejects(reach('care', {}), {
      message: 'Named graphs require a graph service',
    })
  })
})

describe('an addon calling an addon', () => {
  beforeEach(() => resetPikkuState())

  test('hands the second the provider, not the first one’s definitions', async () => {
    const provider = new Provider()
    addon('first', 'timeSeries')
    addon('second', 'timeSeries')
    const first = await reach('first', { timeSeries: appRegistry(provider) })
    const second = await reach('second', first)
    assert.equal(second.timeSeries.first, undefined)
    assert.equal(second.timeSeries.second.provider, provider)
  })

  test('hands an addon with no definitions the bare provider', async () => {
    const provider = new Provider()
    pikkuState('plain', 'package', 'factories', {
      createSingletonServices: async (_config: any, existing: any) => existing,
    })
    const services = await reach('plain', {
      timeSeries: appRegistry(provider),
    })
    assert.equal(services.timeSeries, provider)
  })
})
