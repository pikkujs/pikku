import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { MissingScopeError } from '@pikku/core/errors'
import { rpcService } from '@pikku/core/rpc'

import { boot, HOUR } from './boot.js'

/**
 * The admin addon's virtual-user actions, called the way a screen calls them:
 * by their namespaced names, through `rpc.exposed`, as a signed-in person whose
 * session carries the admin scopes and none of the scaffold's own.
 *
 * What it proves is the part a unit test mocks away: the generated bootstrap
 * registers the declared virtual users where the addon reads them, and a run
 * the addon starts lands on the queue the scaffold's worker consumes.
 */
const as = (app: Awaited<ReturnType<typeof boot>>, scopes: string[]) =>
  rpcService.getContextRPCService(
    app.services as any,
    {
      session: { userId: 'operator', scopes },
    } as any
  )

describe('the admin addon starts virtual-user runs and writes schedules', () => {
  let previousEnv: string | undefined
  beforeEach(() => {
    previousEnv = process.env.PIKKU_ENV
    delete process.env.PIKKU_ENV
  })
  afterEach(() => {
    if (previousEnv === undefined) delete process.env.PIKKU_ENV
    else process.env.PIKKU_ENV = previousEnv
  })

  test('admin:runVirtualUser records a run and queues it for the scaffold worker', async () => {
    const app = await boot('staging')
    const { runId } = (await as(app, ['admin:virtualUsers:run']).exposed(
      'admin:runVirtualUser',
      { virtualUserId: 'guest' }
    )) as { runId: string }

    const [run] = await app.virtualUserRunStore.list({ virtualUserId: 'guest' })
    assert.equal(run!.runId, runId)
    assert.equal(run!.startedBy, 'operator')
    assert.equal(app.queued.length, 1)
    assert.equal(app.queued[0]!.queue, 'pikku-virtual-user-runs')
    assert.equal(app.queued[0]!.options.attempts, 1)
    assert.equal(app.queued[0]!.job.runId, runId)
  })

  test('admin:runVirtualUser is refused without its scope', async () => {
    const app = await boot('staging')
    await assert.rejects(
      as(app, ['admin:virtualUsers:read']).exposed('admin:runVirtualUser', {
        virtualUserId: 'guest',
      }),
      MissingScopeError
    )
    assert.equal((await app.virtualUserRunStore.list()).length, 0)
    assert.equal(app.queued.length, 0)
  })

  test('admin:runVirtualUser never runs in production', async () => {
    const app = await boot('production')
    await assert.rejects(
      as(app, ['admin:virtualUsers:run']).exposed('admin:runVirtualUser', {
        virtualUserId: 'guest',
      }),
      /do not run against production/
    )
    assert.equal((await app.virtualUserRunStore.list()).length, 0)
    assert.equal(app.queued.length, 0)
  })

  test('admin:setVirtualUserSchedule writes the cadence the tick reads', async () => {
    const app = await boot('staging')
    const schedule: any = await as(app, [
      'admin:virtualUsers:schedule',
    ]).exposed('admin:setVirtualUserSchedule', {
      virtualUserId: 'guest',
      enabled: true,
      minIntervalMs: HOUR,
      maxIntervalMs: 2 * HOUR,
    })
    assert.equal(schedule.enabled, true)
    assert.equal(schedule.declared.disposition, 'realistic')
    const row = await app.virtualUserScheduleStore.get('guest')
    assert.equal(row!.enabled, true)
    assert.equal(row!.minIntervalMs, HOUR)
  })

  test('admin:setVirtualUserSchedule is refused under the run scope alone', async () => {
    const app = await boot('staging')
    await assert.rejects(
      as(app, ['admin:virtualUsers:run']).exposed(
        'admin:setVirtualUserSchedule',
        { virtualUserId: 'guest', enabled: true }
      ),
      MissingScopeError
    )
    assert.equal(await app.virtualUserScheduleStore.get('guest'), null)
  })
})
