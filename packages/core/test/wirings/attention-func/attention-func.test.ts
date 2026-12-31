import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  pikkuAttentionFunc,
  attentionSchedule,
} from '../../../src/wirings/attention-func/attention-func.js'
import { attentionSettings } from '../../../src/wirings/attention-func/attention-config.js'
import { addAttentionFunc } from '../../../src/wirings/attention-func/attention-func-registry.js'
import {
  getAttention,
  refreshAttention,
  refreshDueAttention,
} from '../../../src/wirings/attention-func/attention-func-run.js'
import { InMemoryAttentionResultStore } from '../../../src/wirings/attention-func/attention-func-store.js'
import { InMemoryLeaseService } from '../../../src/services/in-memory-lease-service.js'
import type { PikkuAttentionFunc } from '../../../src/wirings/attention-func/attention-func.types.js'

describe('pikkuAttentionFunc', () => {
  const body = async () => undefined

  test('keeps widget, every and func as declared', () => {
    const declared = pikkuAttentionFunc({
      widget: 'health.verdict',
      every: '1m',
      func: body,
    })
    assert.equal(declared.widget, 'health.verdict')
    assert.equal(declared.every, '1m')
    assert.equal(declared.func, body)
  })

  test('refuses a widget that is not <screen>.<slot>', () => {
    for (const widget of [
      'health',
      'health.',
      '.verdict',
      'a.b.c',
      'Health.v',
    ]) {
      assert.throws(
        () => pikkuAttentionFunc({ widget, every: '1m', func: body }),
        /not a '<screen>.<slot>' id/,
        widget
      )
    }
  })

  test('refuses an every that is not whole minutes, hours or days', () => {
    for (const every of ['30s', '1.5m', '0m', 'soon', '90m', '']) {
      assert.throws(
        () => pikkuAttentionFunc({ widget: 'a.b', every, func: body }),
        /every:/,
        every
      )
    }
  })

  test('turns every into the cron it refreshes on', () => {
    assert.equal(attentionSchedule('a.b', '1m'), '*/1 * * * *')
    assert.equal(attentionSchedule('a.b', '15m'), '*/15 * * * *')
    assert.equal(attentionSchedule('a.b', '2h'), '0 */2 * * *')
    assert.equal(attentionSchedule('a.b', '1d'), '0 0 */1 * *')
  })
})

/** A check that never answers but gives up when it is aborted, as a func honouring its signal does. */
const hang = (wire: { signal?: AbortSignal }) =>
  new Promise<never>((_, reject) =>
    wire.signal?.addEventListener('abort', () => reject(wire.signal!.reason))
  )

describe('an attention func as plain function calls', () => {
  let workflowStarts: string[]
  let store: InMemoryAttentionResultStore

  const services = () => pikkuState(null, 'package', 'singletonServices') as any

  const declare = (
    func: PikkuAttentionFunc['func'],
    widget = 'health.verdict',
    options: { every?: string; timeout?: number } = {}
  ) => {
    const every = options.every ?? '1m'
    pikkuState(null, 'attention', 'meta')[widget] = {
      widget,
      every,
      schedule: attentionSchedule(widget, every),
    }
    addAttentionFunc(
      widget,
      pikkuAttentionFunc({ widget, every, timeout: options.timeout, func })
    )
  }

  beforeEach(() => {
    resetPikkuState()
    store = new InMemoryAttentionResultStore()
    workflowStarts = []
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
    } as never)
    const svc = services()
    svc.attentionResults = store
    svc.workflowService = {
      startWorkflow: async (name: string) => {
        workflowStarts.push(name)
        return { runId: 'x' }
      },
    }
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  })

  afterEach(() => {
    mock.timers.reset()
  })

  /** Lets the retry sleeps pass without waiting for them. */
  const settle = async <T>(run: Promise<T>): Promise<T> => {
    let done = false
    const finished = run.finally(() => {
      done = true
    })
    finished.catch(() => {})
    while (!done) {
      mock.timers.tick(1000)
      await new Promise((resolve) => setImmediate(resolve))
    }
    return finished
  }

  const refresh = (projectKey = 'p1', widget = 'health.verdict') =>
    settle(
      refreshAttention(services(), { rpc: {} } as never, {
        projectKey,
        widget,
      })
    )

  test('a func that returns nothing stores a quiet result with the time', async () => {
    declare(async () => undefined)
    const before = Date.now()
    const result = await refresh()
    assert.equal(result?.status, 'quiet')
    assert.equal(result?.score, undefined)
    assert.ok(result!.updatedAt.getTime() >= before)
  })

  test('a score is stored whole, keyed by project and widget', async () => {
    declare(async (_s, data) => ({
      score: 0.8,
      verdict: { tone: 'bad' },
      reason: `broken in ${data.projectKey}`,
      impact: 3,
      since: '2026-11-24T10:00:00Z',
    }))
    await refresh('p1')
    const stored = await getAttention(services(), {
      projectKey: 'p1',
      widget: 'health.verdict',
    })
    assert.equal(stored?.status, 'attention')
    assert.deepEqual(stored?.score, {
      score: 0.8,
      verdict: { tone: 'bad' },
      reason: 'broken in p1',
      impact: 3,
      since: '2026-11-24T10:00:00Z',
    })
    assert.equal(
      await getAttention(services(), {
        projectKey: 'p2',
        widget: 'health.verdict',
      }),
      undefined,
      'another project has no result'
    )
  })

  test('a check that fails is stored as "failed" and not retried', async () => {
    let calls = 0
    declare(async () => {
      calls++
      throw new Error('metrics are down')
    })
    const result = await refresh()
    assert.equal(calls, 1)
    assert.equal(result?.status, 'failed')
    assert.match(result!.error!, /metrics are down/)
  })

  test('a score outside 0..1 is a failure, not a stored result', async () => {
    declare(async () => ({ score: 1.5 }))
    const result = await refresh()
    assert.equal(result?.status, 'failed')
    assert.match(result!.error!, /number from 0 to 1/)
  })

  const tick = () =>
    settle(refreshDueAttention(services(), { rpc: {} } as never))

  /** A tick that returns without advancing the clock, so nothing falls due or times out. */
  const tickNow = () => refreshDueAttention(services(), { rpc: {} } as never)

  const stored = (projectKey = 'p1', widget = 'health.verdict') =>
    store.get(projectKey, widget)

  test('a check that hangs is stored failed and aborted', async () => {
    let signal: AbortSignal | undefined
    declare(async (_s, _d, wire) => {
      signal = wire.signal
      return hang(wire)
    })
    await store.watch('p1', 'health.verdict')
    await tick()
    assert.match((await stored())!.error!, /did not finish within 60000ms/)
    assert.equal(signal?.aborted, true)
  })

  test('a check that ignores its abort is not started again until it settles, and holds up nothing else', async () => {
    let calls = 0
    const finish: Array<() => void> = []
    declare(
      async () => {
        calls++
        await new Promise<void>((resolve) => finish.push(resolve))
        return undefined
      },
      'health.stuck',
      { timeout: 2000 }
    )
    declare(async () => ({ score: 0.1 }))
    services().variables = { get: async () => '1' }
    await store.watch('p1', 'health.stuck')
    await store.watch('p1', 'health.verdict')
    await tick()
    assert.equal(
      (await stored())?.status,
      'attention',
      'the slot was given back'
    )
    mock.timers.tick(120_000)
    await tick()
    assert.equal(calls, 1, 'no second copy beside the abandoned one')
    finish.forEach((resolve) => resolve())
    await new Promise((resolve) => setImmediate(resolve))
    assert.match(
      (await stored('p1', 'health.stuck'))!.error!,
      /did not finish/,
      'a late answer does not overwrite the failure'
    )
    mock.timers.tick(120_000)
    await tick()
    assert.equal(calls, 2)
    finish.forEach((resolve) => resolve())
    await new Promise((resolve) => setImmediate(resolve))
  })

  test('a later tick does not start a check that is still running', async () => {
    let calls = 0
    let finish!: () => void
    declare(async () => {
      calls++
      await new Promise<void>((resolve) => (finish = resolve))
      return undefined
    })
    await store.watch('p1', 'health.verdict')
    const first = tickNow()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(await tickNow(), 0)
    finish()
    assert.equal(await first, 1)
    assert.equal(calls, 1)
  })

  test('a completed check stays in flight without timing out during a slow store write', async () => {
    let calls = 0
    let signal: AbortSignal | undefined
    declare(
      async (_s, _input, wire) => {
        signal = wire.signal
        calls++
        return undefined
      },
      'health.verdict',
      { timeout: 100 }
    )
    await store.watch('p1', 'health.verdict')
    const put = store.put.bind(store)
    let save!: () => void
    const saving = new Promise<void>((resolve) => (save = resolve))
    store.put = async (result) => {
      await saving
      await put(result)
    }
    const first = tickNow()
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(100)
    const second = tickNow()
    await new Promise((resolve) => setImmediate(resolve))
    save()
    await Promise.all([first, second])
    assert.equal(calls, 1)
    assert.equal(signal?.aborted, false)
    assert.equal((await stored())?.status, 'quiet')
  })

  test('instances sharing a leaseService do not check the same one at once', async () => {
    const leases = new InMemoryLeaseService()
    services().leaseService = leases
    let calls = 0
    declare(async () => void calls++)
    await store.watch('p1', 'health.verdict')
    const elsewhere = await leases.acquire(
      'attention:health.verdict:p1',
      'another-instance',
      60_000
    )
    assert.equal(await tickNow(), 0)
    assert.equal(calls, 0, 'the other instance holds it')
    await leases.release(elsewhere!)
    assert.equal(await tickNow(), 1)
    assert.equal(
      await leases.get('attention:health.verdict:p1'),
      null,
      'released once stored'
    )
  })

  test('a result another instance stored while this one waited is not checked again', async () => {
    const leases = new InMemoryLeaseService()
    let calls = 0
    declare(async () => void calls++)
    await store.watch('p1', 'health.verdict')
    const acquire = leases.acquire.bind(leases)
    leases.acquire = async (...args) => {
      await store.put({
        projectKey: 'p1',
        widget: 'health.verdict',
        status: 'quiet',
        updatedAt: new Date(),
      })
      return acquire(...args)
    }
    services().leaseService = leases
    assert.equal(await tickNow(), 0)
    assert.equal(calls, 0)
  })

  test('a tick and a refresh run the widgets they are given, registry or not', async () => {
    const seen: string[] = []
    const widgets = {
      'far.away': {
        every: '1m',
        func: async (_s: unknown, { projectKey }: { projectKey: string }) => {
          seen.push(projectKey)
          return { score: 0.3 }
        },
      },
    }
    await refreshAttention(
      services(),
      {},
      { projectKey: 'p1', widget: 'far.away' },
      widgets
    )
    mock.timers.tick(60_000)
    assert.equal(await refreshDueAttention(services(), {} as never, widgets), 1)
    assert.deepEqual(seen, ['p1', 'p1'])
    assert.equal(
      (
        await getAttention(
          services(),
          { projectKey: 'p1', widget: 'far.away' },
          widgets
        )
      )?.status,
      'attention'
    )
  })

  test('a tick checks only what is older than its every', async () => {
    const seen: string[] = []
    declare(async () => void seen.push('minute'))
    declare(async () => void seen.push('quarter'), 'health.slow', {
      every: '15m',
    })
    await store.watch('p1', 'health.verdict')
    await store.watch('p1', 'health.slow')
    await tickNow()
    assert.deepEqual(seen.sort(), ['minute', 'quarter'], 'never run is due')
    seen.length = 0
    mock.timers.tick(20_000)
    await tickNow()
    assert.deepEqual(seen, [])
    mock.timers.tick(39_000)
    await tickNow()
    assert.deepEqual(seen, ['minute'], 'a 1m func runs on the next minute')
    seen.length = 0
    mock.timers.tick(14 * 60_000)
    await tickNow()
    assert.deepEqual(seen.sort(), ['minute', 'quarter'])
  })

  test('a project that throws is stored failed and the others still run', async () => {
    declare(async (_s, data) => {
      if (data.projectKey === 'p1') throw new Error('p1 is down')
      return undefined
    })
    await store.watch('p1', 'health.verdict')
    await store.watch('p2', 'health.verdict')
    await tick()
    assert.equal((await store.get('p1', 'health.verdict'))?.status, 'failed')
    assert.equal((await store.get('p2', 'health.verdict'))?.status, 'quiet')
  })

  test('a blank variable is unset, not 0', async () => {
    services().variables = { get: async () => '   ' }
    assert.equal((await attentionSettings(services())).refreshConcurrency, 4)
    services().variables = { get: async () => '65' }
    assert.equal(
      (await attentionSettings(services())).refreshConcurrency,
      4,
      'above the cap falls through'
    )
  })

  test('at most four checks run at once, across widgets', async () => {
    let running = 0
    let peak = 0
    declare(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setImmediate(resolve))
      running--
      return undefined
    })
    declare(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setImmediate(resolve))
      running--
      return undefined
    }, 'health.other')
    for (let i = 0; i < 5; i++) {
      await store.watch(`p${i}`, 'health.verdict')
      await store.watch(`p${i}`, 'health.other')
    }
    const count = await tickNow()
    assert.equal(count, 10)
    assert.equal(peak, 4)
  })

  describe('tuning through variables and the declaration', () => {
    const setVariables = (values: Record<string, unknown>) => {
      services().variables = { get: async (name: string) => values[name] }
    }

    test('config.attention is used when no variable is set', async () => {
      services().config = { attention: { refreshConcurrency: 7 } }
      assert.equal((await attentionSettings(services())).refreshConcurrency, 7)
    })

    test('a variable beats config.attention', async () => {
      services().config = { attention: { refreshConcurrency: 7 } }
      setVariables({ ATTENTION_REFRESH_CONCURRENCY: '2' })
      assert.equal((await attentionSettings(services())).refreshConcurrency, 2)
    })

    test('a value that is not a number falls back to the default', async () => {
      setVariables({ ATTENTION_REFRESH_CONCURRENCY: 'lots' })
      assert.equal((await attentionSettings(services())).refreshConcurrency, 4)
    })

    test('ATTENTION_CHECK_TIMEOUT_MS bounds a due check', async () => {
      declare((_s, _d, wire) => hang(wire))
      setVariables({ ATTENTION_CHECK_TIMEOUT_MS: '5000' })
      await store.watch('p1', 'health.verdict')
      await tick()
      assert.match((await stored())!.error!, /did not finish within 5000ms/)
    })

    test('a declared timeout beats the variable', async () => {
      declare((_s, _d, wire) => hang(wire), 'health.verdict', {
        timeout: 2000,
      })
      setVariables({ ATTENTION_CHECK_TIMEOUT_MS: '5000' })
      await store.watch('p1', 'health.verdict')
      await tick()
      assert.match((await stored())!.error!, /did not finish within 2000ms/)
    })

    test('ATTENTION_REFRESH_CONCURRENCY changes how many projects run at once', async () => {
      setVariables({ ATTENTION_REFRESH_CONCURRENCY: '2' })
      let running = 0
      let peak = 0
      declare(async () => {
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setImmediate(resolve))
        running--
        return undefined
      })
      for (let i = 0; i < 6; i++) await store.watch(`p${i}`, 'health.verdict')
      await tickNow()
      assert.equal(peak, 2)
    })
  })

  test('a refresh starts no workflow run', async () => {
    declare(async () => ({ score: 0.2 }))
    await refresh()
    assert.deepEqual(workflowStarts, [])
    assert.equal(
      pikkuState(null, 'workflows', 'meta')['attention.health.verdict'],
      undefined
    )
  })

  test('a manual refresh runs with the app services, not only the ones its caller holds', async () => {
    let seen: any
    declare(async (s: any) => {
      seen = s.kysely
      return undefined
    })
    const kysely = { marker: true }
    services().kysely = kysely
    await settle(
      refreshAttention({}, { rpc: {} } as never, {
        projectKey: 'p1',
        widget: 'health.verdict',
      })
    )
    assert.equal(seen, kysely)
    assert.equal((await store.get('p1', 'health.verdict'))?.status, 'quiet')
  })

  test('a tick refreshes every project that asked, and no other', async () => {
    const seen: string[] = []
    declare(async (_s, data) => {
      seen.push(data.projectKey)
      return { score: 0.1 }
    })
    await refresh('p1')
    await refresh('p2')
    seen.length = 0
    mock.timers.tick(60_000)
    assert.equal(await tickNow(), 2)
    assert.deepEqual(seen.sort(), ['p1', 'p2'])
    assert.deepEqual(workflowStarts, [])
  })

  test('registering a func schedules nothing', () => {
    declare(async () => undefined)
    assert.equal(pikkuState(null, 'scheduler', 'tasks').size, 0)
  })

  test('a widget with no registered func cannot be read or refreshed', async () => {
    await assert.rejects(
      getAttention(services(), { projectKey: 'p1', widget: 'nope.nope' }),
      /No attention func is registered/
    )
  })

  test('two funcs for one widget are refused', () => {
    declare(async () => undefined)
    assert.throws(() => declare(async () => undefined), /already exists/)
  })

  test("an addon's func is read and refreshed like the app's own", async () => {
    const widget = 'addonhealth.verdict'
    pikkuState('@acme/addon-health', 'attention', 'meta')[widget] = {
      widget,
      every: '15m',
      schedule: '*/15 * * * *',
    }
    addAttentionFunc(
      widget,
      pikkuAttentionFunc({ widget, every: '15m', func: async () => undefined }),
      '@acme/addon-health'
    )
    const result = await refresh('p1', widget)
    assert.equal(result?.status, 'quiet')
    assert.equal(
      (await getAttention(services(), { projectKey: 'p1', widget }))?.status,
      'quiet'
    )
    assert.equal(
      pikkuState(null, 'attention', 'meta')[widget]?.schedule,
      '*/15 * * * *'
    )
  })

  test('a func with no CLI metadata is skipped, not registered', () => {
    const warn = console.warn
    console.warn = () => {}
    try {
      addAttentionFunc(
        'x.y',
        pikkuAttentionFunc({ widget: 'x.y', every: '1m', func: async () => {} })
      )
    } finally {
      console.warn = warn
    }
    assert.equal(pikkuState(null, 'attention', 'funcs').has('x.y'), false)
  })
})

describe('InMemoryAttentionResultStore', () => {
  test('list returns the latest run of every widget for one project only', async () => {
    const store = new InMemoryAttentionResultStore()
    const at = new Date('2026-11-24T10:00:00Z')
    await store.put({
      projectKey: 'p1',
      widget: 'health.verdict',
      status: 'quiet',
      updatedAt: at,
    })
    await store.put({
      projectKey: 'p1',
      widget: 'health.verdict',
      status: 'attention',
      score: { score: 0.5 },
      updatedAt: at,
    })
    await store.put({
      projectKey: 'p1',
      widget: 'deploys.latest',
      status: 'failed',
      error: 'down',
      updatedAt: at,
    })
    await store.put({
      projectKey: 'p2',
      widget: 'health.verdict',
      status: 'quiet',
      updatedAt: at,
    })
    const listed = (await store.list('p1')).sort((a, b) =>
      a.widget.localeCompare(b.widget)
    )
    assert.deepEqual(
      listed.map((r) => [r.widget, r.status]),
      [
        ['deploys.latest', 'failed'],
        ['health.verdict', 'attention'],
      ]
    )
    assert.deepEqual(await store.list('p3'), [])
  })

  test('a watched project with no run yet is not listed', async () => {
    const store = new InMemoryAttentionResultStore()
    await store.watch('p1', 'health.verdict')
    assert.deepEqual(await store.list('p1'), [])
    assert.deepEqual(await store.projectKeys('health.verdict'), ['p1'])
  })
})

describe('attention against a store of the caller’s own', () => {
  beforeEach(() => resetPikkuState())

  const widgets = {
    'own.store': { every: '1m', func: async () => ({ score: 0.2 }) },
  }

  test('keeps that store over the app’s', async () => {
    const appStore = new InMemoryAttentionResultStore()
    const own = new InMemoryAttentionResultStore()
    pikkuState(null, 'package', 'singletonServices', {
      attentionResults: appStore,
    } as never)
    await refreshAttention(
      { attentionResults: own },
      {},
      { projectKey: 'p1', widget: 'own.store' },
      widgets
    )
    assert.equal((await own.get('p1', 'own.store'))?.status, 'attention')
    assert.equal(await appStore.get('p1', 'own.store'), undefined)
  })

  test('refuses a widget id that is only an inherited property', async () => {
    await assert.rejects(
      getAttention({}, { projectKey: 'p1', widget: 'toString' }, widgets),
      /No attention func/
    )
  })

  test('one project that cannot be read does not stop the others', async () => {
    const store = new InMemoryAttentionResultStore()
    await store.watch('broken', 'own.store')
    await store.watch('fine', 'own.store')
    const read = store.get.bind(store)
    store.get = async (projectKey, widget) => {
      if (projectKey === 'broken') throw new Error('unreadable')
      return read(projectKey, widget)
    }
    const checked = await refreshDueAttention(
      { attentionResults: store },
      {},
      widgets
    )
    assert.equal(checked, 1)
    assert.equal((await read('fine', 'own.store'))?.status, 'attention')
  })

  test('gives the lease back when the read under it fails', async () => {
    const store = new InMemoryAttentionResultStore()
    await store.watch('p1', 'own.store')
    let reads = 0
    store.get = async () => {
      if (++reads > 1) throw new Error('unreadable')
      return undefined
    }
    const released: unknown[] = []
    const leaseService = {
      acquire: async (key: string) => ({ key }),
      release: async (lease: unknown) => void released.push(lease),
    }
    await refreshDueAttention(
      { attentionResults: store, leaseService },
      {},
      widgets
    )
    assert.equal(released.length, 1)
  })

  test('a boolean variable is unset, not 1', async () => {
    const settings = await attentionSettings({
      variables: { get: async () => true },
    })
    assert.equal(settings.checkMaxTimeoutMs, 5 * 60 * 1000)
  })
})
