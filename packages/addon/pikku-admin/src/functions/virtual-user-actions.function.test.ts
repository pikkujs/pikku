import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { pikkuState } from '@pikku/core/state'

import { runVirtualUser } from './run-virtual-user.function.js'
import { setVirtualUserSchedule } from './set-virtual-user-schedule.function.js'

const guest = {
  id: 'guest',
  name: 'Guest',
  email: 'guest@virtualuser.invalid',
  runnable: true,
  disposition: 'newcomer',
  goals: ['look around'],
}
const target = { ...guest, id: 'target', runnable: false }

const register = (runWorker = true) =>
  pikkuState(null, 'virtualUsers', 'meta', {
    virtualUsers: { guest, target } as any,
    environments: { staging: {}, prod: { production: true } },
    runWorker,
  })

const runStore = () => {
  const started: any[] = []
  return {
    started,
    start: async (run: any) => {
      started.push(run)
      return `run-${started.length}`
    },
  }
}

const queue = () => {
  const added: { name: string; job: any; options: any }[] = []
  return {
    added,
    add: async (name: string, job: any, options: any) => {
      added.push({ name, job, options })
      return 'job-1'
    },
  }
}

const session = { session: { userId: 'u1' } } as never

let previousEnv: string | undefined
beforeEach(() => {
  previousEnv = process.env.PIKKU_ENV
  process.env.PIKKU_ENV = 'staging'
  register()
})
afterEach(() => {
  if (previousEnv === undefined) delete process.env.PIKKU_ENV
  else process.env.PIKKU_ENV = previousEnv
  pikkuState(null, 'virtualUsers', 'meta', null)
})

describe('admin:runVirtualUser', () => {
  test('is gated by its own scope, not the read one', () => {
    assert.deepEqual(runVirtualUser.scopes, ['admin:virtualUsers:run'])
  })

  test('records the run and hands it to the virtual-user queue at one attempt', async () => {
    const store = runStore()
    const q = queue()
    const result = await runVirtualUser.func(
      { virtualUserRunStore: store, queueService: q, config: {} } as never,
      { virtualUserId: 'guest', seed: 7, budget: { steps: 3 } },
      session
    )
    assert.deepEqual(result, { runId: 'run-1' })
    assert.equal(
      store.started[0].disposition,
      'newcomer',
      'the declared disposition'
    )
    assert.equal(store.started[0].startedBy, 'u1')
    assert.equal(q.added.length, 1)
    assert.equal(q.added[0]!.name, 'pikku-virtual-user-runs')
    assert.deepEqual(q.added[0]!.options, { attempts: 1, pikkuUserId: 'u1' })
    assert.equal(q.added[0]!.job.runId, 'run-1')
    assert.equal(q.added[0]!.job.seed, 7)
    assert.deepEqual(q.added[0]!.job.budget, { steps: 3 })
  })

  test('refuses before recording when nothing consumes the queue', async () => {
    register(false)
    const store = runStore()
    const q = queue()
    await assert.rejects(
      runVirtualUser.func(
        { virtualUserRunStore: store, queueService: q, config: {} } as never,
        { virtualUserId: 'guest' },
        session
      ),
      /scaffold\.virtualUser/
    )
    assert.equal(store.started.length, 0)
    assert.equal(q.added.length, 0)
  })

  test('refuses in a production environment, recording nothing', async () => {
    process.env.PIKKU_ENV = 'prod'
    const store = runStore()
    const q = queue()
    await assert.rejects(
      runVirtualUser.func(
        { virtualUserRunStore: store, queueService: q, config: {} } as never,
        { virtualUserId: 'guest' },
        session
      ),
      /do not run against production/
    )
    assert.equal(store.started.length, 0)
    assert.equal(q.added.length, 0)
  })

  test('treats an unnamed environment as production when environments are configured', async () => {
    delete process.env.PIKKU_ENV
    const store = runStore()
    await assert.rejects(
      runVirtualUser.func(
        {
          virtualUserRunStore: store,
          queueService: queue(),
          config: {},
        } as never,
        { virtualUserId: 'guest' },
        session
      ),
      /do not run against production/
    )
    assert.equal(store.started.length, 0)
  })

  test('refuses an undeclared and an acted-upon virtual user', async () => {
    const services = {
      virtualUserRunStore: runStore(),
      queueService: queue(),
      config: {},
    } as never
    await assert.rejects(
      runVirtualUser.func(services, { virtualUserId: 'nobody' }, session),
      /Unknown virtual user/
    )
    await assert.rejects(
      runVirtualUser.func(services, { virtualUserId: 'target' }, session),
      /acted upon/
    )
  })

  test('says what is missing when the bootstrap registered no virtual users', async () => {
    pikkuState(null, 'virtualUsers', 'meta', null)
    await assert.rejects(
      runVirtualUser.func(
        { virtualUserRunStore: runStore(), queueService: queue() } as never,
        { virtualUserId: 'guest' },
        session
      ),
      /pikku-virtual-users-meta\.gen\.ts/
    )
  })
})

describe('admin:setVirtualUserSchedule', () => {
  const scheduleStore = () => {
    const rows = new Map<string, any>()
    return {
      rows,
      get: async (id: string) => rows.get(id) ?? null,
      set: async (input: any) => {
        const row = {
          enabled: false,
          goals: [],
          budget: null,
          minIntervalMs: 3_600_000,
          maxIntervalMs: 7_200_000,
          nextRunAt: new Date('2026-01-01T00:00:00Z'),
          lastRunId: null,
          lastRunAt: null,
          ...rows.get(input.virtualUserId),
          ...Object.fromEntries(
            Object.entries(input).filter(([, v]) => v !== undefined)
          ),
        }
        rows.set(input.virtualUserId, row)
        return row
      },
    }
  }

  test('is gated by its own scope', () => {
    assert.deepEqual(setVirtualUserSchedule.scopes, [
      'admin:virtualUsers:schedule',
    ])
  })

  test('writes the cadence and answers with what is declared beside it', async () => {
    const store = scheduleStore()
    const schedule = (await setVirtualUserSchedule.func(
      { virtualUserScheduleStore: store, config: {} } as never,
      { virtualUserId: 'guest', enabled: true },
      session
    ))!
    assert.equal(schedule.enabled, true)
    assert.equal(
      schedule.disposition,
      'newcomer',
      'a new row takes the declared disposition'
    )
    assert.deepEqual(schedule.declared, {
      disposition: 'newcomer',
      goals: ['look around'],
    })
    assert.equal(schedule.nextRunAt, '2026-01-01T00:00:00.000Z')
  })

  test('refuses to enable a schedule in production, writing nothing', async () => {
    process.env.PIKKU_ENV = 'prod'
    const store = scheduleStore()
    await assert.rejects(
      setVirtualUserSchedule.func(
        { virtualUserScheduleStore: store, config: {} } as never,
        { virtualUserId: 'guest', enabled: true },
        session
      ),
      /do not run against production/
    )
    assert.equal(store.rows.size, 0)
  })

  test('refuses an acted-upon virtual user', async () => {
    await assert.rejects(
      setVirtualUserSchedule.func(
        { virtualUserScheduleStore: scheduleStore(), config: {} } as never,
        { virtualUserId: 'target', enabled: false },
        session
      ),
      /acted upon/
    )
  })
})
