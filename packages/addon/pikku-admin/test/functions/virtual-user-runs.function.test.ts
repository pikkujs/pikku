import assert from 'node:assert/strict'
import { test } from 'node:test'

import { runVirtualUser } from '../../src/functions/run-virtual-user.function.js'
import { setVirtualUserSchedule } from '../../src/functions/set-virtual-user-schedule.function.js'

/**
 * The admin addon has no generated module to import the declarations from, so
 * both functions read them from the host's meta. These check that path and that
 * the production rule still holds through it.
 */
const declared = {
  dana: {
    id: 'dana',
    name: 'Dana',
    email: 'dana@virtualuser.local',
    roles: ['dispatcher'],
    goals: ['Get every urgent job on a van before ten'],
    tags: [],
    runnable: true,
  },
}

const metaService = (
  environments: Record<string, { production?: boolean }> = {}
) =>
  ({
    getVirtualUsersMeta: async () => declared,
    getVirtualUserEnvironmentsMeta: async () => environments,
  }) as never

const runStore = () => {
  const started: any[] = []
  const failed: any[] = []
  const store = {
    start: async (start: any) => {
      started.push(start)
      return `run-${started.length}`
    },
    complete: async () => {},
    fail: async (runId: string, error: string) => {
      failed.push({ runId, error })
    },
    get: async () => null,
    list: async () => [],
    steps: async () => [],
  }
  return { store, started, failed }
}

const silent = { info() {}, warn() {}, error() {}, debug() {} }
const noVariables = { get: async () => undefined } as never

test('runVirtualUser starts a declared virtual user from meta and answers with the run id at once', async () => {
  const { store, started } = runStore()
  const result = await runVirtualUser.func(
    {
      virtualUserRunStore: store,
      metaService: metaService(),
      variables: noVariables,
      logger: silent,
      config: { nodeEnv: 'development' },
    } as never,
    { virtualUserId: 'dana' },
    { session: { userId: 'admin-1' } } as never
  )
  assert.deepEqual(result, { runId: 'run-1' })
  assert.equal(started[0].virtualUserId, 'dana')
  assert.equal(started[0].startedBy, 'admin-1')
})

test('runVirtualUser is refused in production, and nothing is recorded', async () => {
  const { store, started } = runStore()
  await assert.rejects(
    runVirtualUser.func(
      {
        virtualUserRunStore: store,
        metaService: metaService(),
        variables: noVariables,
        logger: silent,
        config: { nodeEnv: 'production' },
      } as never,
      { virtualUserId: 'dana' },
      { session: { userId: 'admin-1' } } as never
    ),
    /Virtual users do not run against production/
  )
  assert.equal(started.length, 0)
})

test('a run that cannot go ahead after it was started records why', async () => {
  const { store, failed } = runStore()
  await runVirtualUser.func(
    {
      virtualUserRunStore: store,
      metaService: metaService(),
      variables: noVariables,
      logger: silent,
      config: { nodeEnv: 'development' },
    } as never,
    { virtualUserId: 'dana' },
    { session: { userId: 'admin-1' } } as never
  )
  // The run goes on after the answer; give it the turn it needs to fail.
  for (let i = 0; i < 20 && failed.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(failed.length, 1)
  assert.equal(failed[0].runId, 'run-1')
})

test('setVirtualUserSchedule writes a schedule for a virtual user declared in meta', async () => {
  const written: any[] = []
  const store = {
    get: async () => null,
    // As a real store answers: the row it kept, with its dates filled in.
    set: async (row: any) => {
      written.push(row)
      return { ...row, nextRunAt: row.nextRunAt ?? new Date(), lastRunAt: null }
    },
    list: async () => [],
  }
  await setVirtualUserSchedule.func(
    {
      virtualUserScheduleStore: store,
      metaService: metaService(),
      config: { nodeEnv: 'development' },
    } as never,
    { virtualUserId: 'dana', enabled: true },
    {} as never
  )
  assert.equal(written.length, 1)
  assert.equal(written[0].virtualUserId, 'dana')
  assert.equal(written[0].enabled, true)
})

// Signing in happens before the run can record anything itself, so a failure
// there used to leave the record `running` with nothing to say why.
test('a run whose sign-in fails records the failure', async () => {
  const { store, failed } = runStore()
  await runVirtualUser.func(
    {
      virtualUserRunStore: store,
      metaService: metaService(),
      variables: noVariables,
      logger: silent,
      config: { nodeEnv: 'development' },
      auth: async () => {
        throw new Error('auth is not ready')
      },
    } as never,
    { virtualUserId: 'dana' },
    { session: { userId: 'admin-1' } } as never
  )
  for (let i = 0; i < 20 && failed.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.deepEqual(failed, [{ runId: 'run-1', error: 'auth is not ready' }])
})

// The production rule is read from the environments the build wrote to meta,
// not only from the app's config.
test('runVirtualUser is refused where meta says the environment is production', async () => {
  const { store, started } = runStore()
  const previous = process.env.PIKKU_ENV
  process.env.PIKKU_ENV = 'live'
  try {
    await assert.rejects(
      runVirtualUser.func(
        {
          virtualUserRunStore: store,
          metaService: metaService({ staging: {}, live: { production: true } }),
          variables: noVariables,
          logger: silent,
          config: { nodeEnv: 'development' },
        } as never,
        { virtualUserId: 'dana' },
        { session: { userId: 'admin-1' } } as never
      ),
      /Virtual users do not run against production/
    )
  } finally {
    if (previous === undefined) delete process.env.PIKKU_ENV
    else process.env.PIKKU_ENV = previous
  }
  assert.equal(started.length, 0)
})
