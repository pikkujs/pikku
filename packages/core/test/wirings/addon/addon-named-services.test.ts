import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { defineGraph, InMemoryGraphService } from '../../../src/graph/index.js'
import { StubTracker } from '../../../src/services/stub-tracker.js'
import {
  defineTimeSeries,
  InMemoryTimeSeriesService,
} from '../../../src/time-series/index.js'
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

/** An addon bound as the CLI binds it. */
const realAddon = (name: string, factory = false) => {
  const definition = defineTimeSeries({
    name,
    series: { pulse: { value: 'number' } },
  })
  pikkuState(name, 'package', 'bindNamedServices', {
    timeSeries: async (provider) => ({ [name]: definition.bind(provider) }),
  })
  if (factory) {
    pikkuState(name, 'package', 'factories', {
      createSingletonServices: async (_config: any, existing: any) => ({
        ...existing,
      }),
    })
  }
}

const realGraphAddon = (name: string, temporal = false) => {
  const definition = defineGraph({
    name,
    temporal,
    relations: { sees: { from: 'person', to: 'person' } },
  })
  pikkuState(name, 'package', 'bindNamedServices', {
    graph: async (provider) => ({ [name]: definition.bind(provider) }),
  })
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

    test('start without a provider, and fail where one is used', async () => {
      realAddon('vitals', factory)
      const services = await reach('vitals', {})
      const { timeSeries } = await services
      assert.equal((await timeSeries) === timeSeries, true)
      assert.match(JSON.stringify({ timeSeries }), /vitals/)
      assert.ok('vitals' in timeSeries)
      const message = 'Named time series require a timeSeries service'
      const { pulse } = timeSeries.vitals.scope('ada')
      await assert.rejects(pulse.record(1), { message })
      await assert.rejects(pulse.latest(), { message })
      await assert.rejects(timeSeries.vitals.removeScope('ada'), { message })
      assert.throws(() => timeSeries.latest, { message })
    })

    test('keep nothing until a provider turns up', async () => {
      realAddon('vitals', factory)
      await reach('vitals', {})
      const provider = new InMemoryTimeSeriesService()
      const { timeSeries } = await reach('vitals', { timeSeries: provider })
      await timeSeries.vitals.scope('ada').pulse.record(1)
      assert.equal(
        (
          await provider.latest({
            name: 'vitals',
            scope: 'ada',
            series: 'pulse',
          })
        )?.value,
        1
      )
    })

    test('show only the addon’s definitions when enumerated', async () => {
      addon('vitals', 'timeSeries', factory)
      const { timeSeries } = await reach('vitals', {
        timeSeries: appRegistry(new Provider()),
      })
      assert.ok('vitals' in timeSeries)
      assert.ok(!('health' in timeSeries))
      assert.deepEqual(Object.keys(timeSeries), ['vitals'])
      assert.deepEqual(Object.keys({ ...timeSeries }), ['vitals'])
    })

    test('take a frozen object as the provider', async () => {
      const provider = Object.freeze({ latest: () => 'frozen' })
      addon('vitals', 'timeSeries', factory)
      const { timeSeries } = await reach('vitals', { timeSeries: provider })
      assert.equal(timeSeries.latest(), 'frozen')
      assert.equal(timeSeries.vitals.provider, provider)
    })

    test('take stubbed graph and time series services', async () => {
      const tracker = new StubTracker()
      addon('both', 'timeSeries', factory)
      pikkuState('both', 'package', 'bindNamedServices', {
        graph: async (provider: any) => ({ care: { provider } }),
        timeSeries: async (provider: any) => ({ vitals: { provider } }),
      })
      const { graph, timeSeries } = await reach('both', {
        graph: tracker.stub('graph'),
        timeSeries: tracker.stub('timeSeries'),
      })
      await graph.connect('a', 'b')
      await timeSeries.latest('key')
      assert.ok(graph.care)
      assert.ok(timeSeries.vitals)
      assert.deepEqual(
        tracker.getCalls().map((call) => `${call.service}.${call.method}`),
        ['graph.connect', 'timeSeries.latest']
      )
    })
  })
}

test('an addon with no named services is handed the caller’s own object', async () => {
  resetPikkuState()
  const parent = { logger: console }
  assert.equal(
    await getOrCreatePackageSingletonServices('plain', parent as any),
    parent
  )
})

test('a later call reuses what a factory built without a provider', async () => {
  resetPikkuState()
  let runs = 0
  realAddon('vitals')
  pikkuState('vitals', 'package', 'factories', {
    createSingletonServices: async () => ({ run: ++runs }) as any,
  })
  assert.equal((await reach('vitals', {})).run, 1)
  const later = await reach('vitals', {
    timeSeries: new InMemoryTimeSeriesService(),
  })
  assert.equal(later.run, 1)
  assert.equal(
    await later.timeSeries.vitals.scope('a').pulse.latest(),
    undefined
  )
  assert.equal(runs, 1)
})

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

  test('fail where a missing provider is used', async () => {
    realGraphAddon('care')
    const { graph } = await reach('care', {})
    const { sees } = graph.care.scope('ada')
    const node = graph.care.node('person', 'ada')
    await assert.rejects(sees.connect(node, node), {
      message: 'Named graphs require a graph service',
    })
  })
})

describe('a temporal graph in an addon', () => {
  beforeEach(() => resetPikkuState())

  /** History sits on the prototype, where a spread does not reach. */
  class GetterGraph extends InMemoryGraphService {
    #store = new InMemoryGraphService().temporal
    override get temporal() {
      return this.#store
    }
  }

  test('keeps history that sits on the provider’s prototype', async () => {
    const provider = new GetterGraph()
    realGraphAddon('care', true)
    const { graph } = await reach('care', {
      graph: { [NAMED_PROVIDER]: provider },
    })
    const care = graph.care.scope('ada')
    const node = graph.care.node('person', 'ada')
    await care.sees.connect(node, node, { at: 1000 })
    assert.equal(await care.sees.at(2000).has(node, node), true)
    assert.equal(graph.temporal, provider.temporal)
  })

  test('starts without a provider, and fails where one is used', async () => {
    realGraphAddon('care', true)
    const { graph } = await reach('care', {})
    const { sees } = graph.care.scope('ada')
    const node = graph.care.node('person', 'ada')
    const message = 'Named graphs require a graph service'
    await assert.rejects(sees.connect(node, node, { at: 1000 }), { message })
    await assert.rejects(sees.at(2000, { knownAt: 3000 }).has(node, node), {
      message,
    })
  })
})

describe('an addon calling an addon', () => {
  beforeEach(() => resetPikkuState())

  test('does not hand on a placeholder as a provider', async () => {
    realAddon('first')
    realAddon('second')
    const first = await reach('first', {})
    await reach('second', first)
    const provider = new InMemoryTimeSeriesService()
    const second = await reach('second', { timeSeries: provider })
    await second.timeSeries.second.scope('a').pulse.record(1)
    assert.equal(
      (await provider.latest({ name: 'second', scope: 'a', series: 'pulse' }))
        ?.value,
      1
    )
  })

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
