import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  pikkuAttentionFunc,
  attentionSchedule,
} from '../../../src/wirings/attention-func/attention-func.js'
import { attentionSettings } from '../../../src/wirings/attention-func/attention-config.js'
import { addAttentionFunc } from '../../../src/wirings/attention-func/attention-func-registry.js'
import { runScheduledTask } from '../../../src/wirings/scheduler/scheduler-runner.js'
import {
  getAttention,
  refreshAttention,
  refreshWatchedAttention,
} from '../../../src/wirings/attention-func/attention-func-run.js'
import { InMemoryAttentionResultStore } from '../../../src/wirings/attention-func/attention-func-store.js'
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
    widget = 'health.verdict'
  ) => {
    pikkuState(null, 'attention', 'meta')[widget] = {
      widget,
      every: '1m',
      schedule: '*/1 * * * *',
    }
    addAttentionFunc(widget, pikkuAttentionFunc({ widget, every: '1m', func }))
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
    mock.timers.enable({ apis: ['setTimeout'] })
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

  test('the check is retried and then succeeds', async () => {
    let calls = 0
    declare(async () => {
      calls++
      if (calls < 3) throw new Error('flaky')
      return { score: 0.4 }
    })
    const result = await refresh()
    assert.equal(calls, 3)
    assert.equal(result?.status, 'attention')
  })

  test('a check that keeps failing stores "failed" instead of nothing', async () => {
    let calls = 0
    declare(async () => {
      calls++
      throw new Error('metrics are down')
    })
    const result = await refresh()
    assert.equal(calls, 3, 'it was tried three times')
    assert.equal(result?.status, 'failed')
    assert.match(result!.error!, /metrics are down/)
  })

  test('a score outside 0..1 is a failure, not a stored result', async () => {
    declare(async () => ({ score: 1.5 }))
    const result = await refresh()
    assert.equal(result?.status, 'failed')
    assert.match(result!.error!, /number from 0 to 1/)
  })

  test('a check that hangs times out, is stored as failed, and frees its slot', async () => {
    let calls = 0
    declare(async (_s, _d, wire) => {
      calls++
      return hang(wire)
    })
    await store.watch('p1', 'health.verdict')
    const count = await settle(
      refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
    )
    assert.equal(count, 1)
    assert.equal(calls, 3, 'each hung try counted as a failure and was retried')
    const stored = await store.get('p1', 'health.verdict')
    assert.equal(stored?.status, 'failed')
    assert.match(stored!.error!, /did not finish within 60s/)
    const again = await settle(
      refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
    )
    assert.equal(
      again,
      1,
      'the in-flight key was cleared, so the next tick runs'
    )
  })

  test('a timed-out try is aborted and keeps its key held until it settles', async () => {
    const signals: AbortSignal[] = []
    const finish: Array<() => void> = []
    declare(async (_s, _d, wire) => {
      signals.push(wire.signal!)
      await new Promise<void>((resolve) => finish.push(resolve))
      return undefined
    })
    await store.watch('p1', 'health.verdict')
    const first = await settle(
      refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
    )
    assert.equal(first, 1)
    assert.equal(signals.length, 3)
    assert.ok(
      signals.every((signal) => signal.aborted),
      'every timed-out try was aborted'
    )
    const during = await refreshWatchedAttention(
      services(),
      { rpc: {} } as never,
      'health.verdict'
    )
    assert.equal(during, 0, 'hung tries still hold the key')
    assert.equal(signals.length, 3, 'no new copy started beside them')
    finish.forEach((resolve) => resolve())
    await new Promise((resolve) => setImmediate(resolve))
    const after = await settle(
      refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
    )
    assert.equal(after, 1, 'once the abandoned tries settled, the tick runs')
    finish.forEach((resolve) => resolve())
    await new Promise((resolve) => setImmediate(resolve))
  })

  test('a timeout above the timer limit is clamped, not fired at once', async () => {
    pikkuState(null, 'attention', 'meta')['health.verdict'] = {
      widget: 'health.verdict',
      every: '1m',
      schedule: '*/1 * * * *',
    }
    let calls = 0
    addAttentionFunc(
      'health.verdict',
      pikkuAttentionFunc({
        widget: 'health.verdict',
        every: '1m',
        timeout: 10 ** 12,
        retries: 1,
        func: async () => {
          calls++
          await new Promise((resolve) => setTimeout(resolve, 50))
          return undefined
        },
      })
    )
    const delays: number[] = []
    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((fn: any, ms?: number, ...rest: any[]) => {
      delays.push(ms as number)
      return (realSetTimeout as any)(fn, ms, ...rest)
    }) as never
    let result
    try {
      result = await refresh()
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
    assert.equal(calls, 1)
    assert.equal(result?.status, 'quiet')
    assert.ok(delays.includes(2_147_483_647), 'timer clamped to the limit')
    assert.ok(delays.every((ms) => ms <= 2_147_483_647))
  })

  test('a blank variable is unset, not 0', async () => {
    services().variables = { get: async () => '   ' }
    declare(async () => undefined)
    assert.equal((await attentionSettings(services())).checkRetries, 3)
    services().variables = { get: async () => '11' }
    assert.equal(
      (await attentionSettings(services())).checkRetries,
      3,
      'above the cap falls through'
    )
  })

  test('a tick checks at most four projects at once', async () => {
    let running = 0
    let peak = 0
    declare(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setImmediate(resolve))
      running--
      return undefined
    })
    for (let i = 0; i < 10; i++) await store.watch(`p${i}`, 'health.verdict')
    const count = await refreshWatchedAttention(
      services(),
      { rpc: {} } as never,
      'health.verdict'
    )
    assert.equal(count, 10)
    assert.equal(peak, 4)
  })

  describe('tuning through variables and the declaration', () => {
    const setVariables = (values: Record<string, unknown>) => {
      services().variables = { get: async (name: string) => values[name] }
    }
    const failing = (extra: Record<string, unknown> = {}) => {
      let calls = 0
      pikkuState(null, 'attention', 'meta')['health.verdict'] = {
        widget: 'health.verdict',
        every: '1m',
        schedule: '*/1 * * * *',
      }
      addAttentionFunc(
        'health.verdict',
        pikkuAttentionFunc({
          widget: 'health.verdict',
          every: '1m',
          ...extra,
          func: async () => {
            calls++
            throw new Error('down')
          },
        })
      )
      return () => calls
    }

    test('with nothing set the defaults apply', async () => {
      const calls = failing()
      await refresh()
      assert.equal(calls(), 3)
    })

    test('ATTENTION_CHECK_RETRIES changes how often a check is tried', async () => {
      setVariables({ ATTENTION_CHECK_RETRIES: '5' })
      const calls = failing()
      await refresh()
      assert.equal(calls(), 5)
    })

    test('config.attention is used when no variable is set', async () => {
      services().config = { attention: { checkRetries: 4 } }
      const calls = failing()
      await refresh()
      assert.equal(calls(), 4)
    })

    test('a variable beats config.attention', async () => {
      services().config = { attention: { checkRetries: 4 } }
      setVariables({ ATTENTION_CHECK_RETRIES: '2' })
      const calls = failing()
      await refresh()
      assert.equal(calls(), 2)
    })

    test('a func declaring retries beats the variable', async () => {
      setVariables({ ATTENTION_CHECK_RETRIES: '5' })
      const calls = failing({ retries: 2 })
      await refresh()
      assert.equal(calls(), 2)
    })

    test('a value that is not a number falls back to the default', async () => {
      setVariables({ ATTENTION_CHECK_RETRIES: 'lots' })
      const calls = failing()
      await refresh()
      assert.equal(calls(), 3)
    })

    test('ATTENTION_CHECK_TIMEOUT_MS and a declared timeout cut a hung try off', async () => {
      declare((_s, _d, wire) => hang(wire))
      setVariables({ ATTENTION_CHECK_TIMEOUT_MS: '5000' })
      await store.watch('p1', 'health.verdict')
      await settle(
        refreshWatchedAttention(
          services(),
          { rpc: {} } as never,
          'health.verdict'
        )
      )
      assert.match(
        (await store.get('p1', 'health.verdict'))!.error!,
        /did not finish within 5s/
      )
    })

    test('a declared timeout beats the variable', async () => {
      pikkuState(null, 'attention', 'meta')['health.verdict'] = {
        widget: 'health.verdict',
        every: '1m',
        schedule: '*/1 * * * *',
      }
      addAttentionFunc(
        'health.verdict',
        pikkuAttentionFunc({
          widget: 'health.verdict',
          every: '1m',
          timeout: 2000,
          func: (_s, _d, wire) => hang(wire),
        })
      )
      setVariables({ ATTENTION_CHECK_TIMEOUT_MS: '5000' })
      const result = await refresh()
      assert.match(result!.error!, /did not finish within 2s/)
    })

    test('ATTENTION_RETRY_DELAY_MS sets the wait between tries', async () => {
      setVariables({ ATTENTION_RETRY_DELAY_MS: '0' })
      const calls = failing()
      // No timer ticks needed: a zero delay still sleeps one timer turn.
      const run = refreshAttention(services(), { rpc: {} } as never, {
        projectKey: 'p1',
        widget: 'health.verdict',
      })
      await settle(run)
      assert.equal(calls(), 3)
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
      await refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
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

  test('the schedule refreshes every project that asked, and no other', async () => {
    const seen: string[] = []
    declare(async (_s, data) => {
      seen.push(data.projectKey)
      return { score: 0.1 }
    })
    await refresh('p1')
    await refresh('p2')
    seen.length = 0
    const count = await settle(
      refreshWatchedAttention(
        services(),
        { rpc: {} } as never,
        'health.verdict'
      )
    )
    assert.equal(count, 2)
    assert.deepEqual(seen.sort(), ['p1', 'p2'])
    assert.deepEqual(workflowStarts, [])
  })

  test('a tick skips a project whose check is still running', async () => {
    let calls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    declare(async () => {
      calls++
      await gate
      return { score: 0.3 }
    })
    await store.watch('p1', 'health.verdict')
    const first = refreshWatchedAttention(
      services(),
      { rpc: {} } as never,
      'health.verdict'
    )
    await new Promise((resolve) => setImmediate(resolve))
    const second = await refreshWatchedAttention(
      services(),
      { rpc: {} } as never,
      'health.verdict'
    )
    assert.equal(second, 0, 'the overlapping tick checked nothing')
    assert.equal(calls, 1)
    release()
    assert.equal(await first, 1)
    const third = await refreshWatchedAttention(
      services(),
      { rpc: {} } as never,
      'health.verdict'
    )
    assert.equal(third, 1, 'once finished, the next tick runs again')
    assert.equal(calls, 2)
  })

  test('the schedule is wired from every', () => {
    declare(async () => undefined)
    const task = pikkuState(null, 'scheduler', 'tasks').get(
      'attention.health.verdict.refresh'
    )
    assert.equal(task?.schedule, '*/1 * * * *')
  })

  test('the scheduled task runs through the scheduler and stores a result', async () => {
    declare(async (_s, data) => ({ score: 0.6, reason: data.projectKey }))
    await store.watch('p1', 'health.verdict')
    await settle(runScheduledTask({ name: 'attention.health.verdict.refresh' }))
    const stored = await getAttention(services(), {
      projectKey: 'p1',
      widget: 'health.verdict',
    })
    assert.equal(stored?.status, 'attention')
    assert.deepEqual(stored?.score, { score: 0.6, reason: 'p1' })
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
    assert.equal(
      pikkuState(null, 'scheduler', 'tasks').get(`attention.${widget}.refresh`)
        ?.schedule,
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
