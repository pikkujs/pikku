import { Buffer } from 'node:buffer'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState } from '@pikku/core/state'
import { addFunction } from '@pikku/core/function'

import { InMemorySchedulerService } from '../src/in-memory-scheduler-service.js'

const waitFor = async (predicate: () => boolean, withinMs = 2000) => {
  const deadline = Date.now() + withinMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

function registerDelivery(name: string) {
  const errors: string[] = []
  const calls: unknown[] = []
  const logger = {
    info() {},
    warn() {},
    debug() {},
    error: (message: string) => errors.push(message),
  }
  pikkuState(null, 'package', 'singletonServices', { logger } as any)
  pikkuState(null, 'function', 'meta')[name] = {
    pikkuFuncId: name,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: false,
    scopes: ['parcels:send'],
  }
  addFunction(name, {
    auth: true,
    scopes: ['parcels:send'],
    func: async (_services, data, wire) => {
      calls.push({
        data,
        userId: wire.session?.userId,
        scopes: wire.session?.scopes,
        traceId: wire.trace?.traceId,
        parentSpanId: wire.trace?.parentSpanId,
      })
    },
  })
  return { calls, errors }
}

describe('InMemorySchedulerService scheduleRPC', () => {
  test('a delayed RPC keeps its scheduling session, input and parent trace', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const name = 'deliverParcel'
    const { calls, errors } = registerDelivery(name)
    const scheduler = new InMemorySchedulerService()
    const traceId = '1234567890abcdef1234567890abcdef'
    const parentSpanId = '0123456789abcdef'
    const input = { parcel: { id: 'A42' } }
    const session = { userId: 'owner', scopes: ['parcels:send'] }
    try {
      const taskId = await scheduler.scheduleRPC(
        10,
        name,
        input,
        session,
        `00-${traceId}-${parentSpanId}-01`
      )
      input.parcel.id = 'changed'
      session.scopes.length = 0
      const task = await scheduler.getTask(taskId)
      assert.ok(task?.session)
      task.data.parcel.id = 'inspected'
      task.session.userId = 'other'
      task.scheduledFor.setTime(0)
      const [summary] = await scheduler.getAllTasks()
      assert.ok(summary)
      assert.ok(summary.scheduledFor.getTime() > 0)
      summary.scheduledFor.setTime(0)
      const pending = await scheduler.getTask(taskId)
      assert.ok(pending?.scheduledFor.getTime())
      assert.equal(pending.session?.userId, 'owner')
      assert.deepEqual(pending.session?.scopes, ['parcels:send'])
      assert.equal(pending.data.parcel.id, 'A42')
      t.mock.timers.tick(10)
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.deepEqual(errors, [])
      assert.deepEqual(calls, [
        {
          data: { parcel: { id: 'A42' } },
          userId: 'owner',
          scopes: ['parcels:send'],
          traceId,
          parentSpanId,
        },
      ])
      assert.equal(await scheduler.getTask(taskId), null)
    } finally {
      await scheduler.close()
    }
  })

  test('binary input is isolated and retains nested Node buffers through dispatch', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const name = 'deliverBinaryParcel'
    const { calls, errors } = registerDelivery(name)
    const scheduler = new InMemorySchedulerService()
    const bytes = Buffer.from('A42')
    const view = new Uint8Array(new SharedArrayBuffer(2))
    view.set([5, 6])
    try {
      const id = await scheduler.scheduleRPC(
        10,
        name,
        { packages: [{ bytes }], view },
        { userId: 'owner', scopes: ['parcels:send'] }
      )
      bytes.fill(0)
      view.fill(0)
      const task = await scheduler.getTask(id)
      assert.ok(task)
      const inspected = task.data.packages[0].bytes
      assert.ok(Buffer.isBuffer(inspected))
      assert.equal(inspected.toString('utf8'), 'A42')
      assert.deepEqual(task.data.view, new Uint8Array([5, 6]))
      inspected.fill(1)
      task.data.view.fill(1)
      t.mock.timers.tick(10)
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.deepEqual(errors, [])
      assert.equal(calls.length, 1)
      const [call] = calls
      assert.ok(call && typeof call === 'object' && 'data' in call)
      assert.deepEqual(call.data, {
        packages: [{ bytes: Buffer.from('A42') }],
        view: new Uint8Array([5, 6]),
      })
    } finally {
      await scheduler.close()
    }
  })

  test('a scheduled RPC still checks the session and required scopes when it runs', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const name = 'protectedDelivery'
    const { calls, errors } = registerDelivery(name)
    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.scheduleRPC(10, name, {})
      await scheduler.scheduleRPC(10, name, {}, { userId: 'owner', scopes: [] })
      t.mock.timers.tick(10)
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.deepEqual(calls, [])
      assert.equal(errors.length, 2)
      assert.ok(
        errors.some((e) => e.includes('MissingSessionError')),
        errors.join('\n')
      )
      assert.ok(
        errors.some((e) => e.includes('MissingScopeError')),
        errors.join('\n')
      )
      assert.deepEqual(await scheduler.getAllTasks(), [])
    } finally {
      await scheduler.close()
    }
  })

  test('unscheduling a pending RPC prevents it from running', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const name = 'cancelDelivery'
    const { calls, errors } = registerDelivery(name)
    const scheduler = new InMemorySchedulerService()
    try {
      const taskId = await scheduler.scheduleRPC(
        10,
        name,
        {},
        {
          userId: 'owner',
          scopes: ['parcels:send'],
        }
      )
      assert.equal(await scheduler.unschedule(taskId), true)
      assert.equal(await scheduler.unschedule(taskId), false)
      assert.equal(await scheduler.getTask(taskId), null)
      t.mock.timers.tick(10)
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.deepEqual(calls, [])
      assert.deepEqual(errors, [])
    } finally {
      await scheduler.close()
    }
  })

  test('an input that cannot be copied never creates a pending task', async () => {
    const scheduler = new InMemorySchedulerService()
    try {
      await assert.rejects(
        scheduler.scheduleRPC(10, 'copyInput', { fn: () => {} }),
        {
          name: 'DataCloneError',
        }
      )
      assert.deepEqual(await scheduler.getAllTasks(), [])
    } finally {
      await scheduler.close()
    }
  })

  test('invokes the named RPC with its data once the delay elapses', async () => {
    const errors: string[] = []
    const logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      error: (message: string) => errors.push(message),
    }
    pikkuState(null, 'package', 'singletonServices', { logger } as any)

    const calls: unknown[] = []
    addFunction(
      'delayedTestRpc',
      {
        func: async (_services: any, data: unknown) => calls.push(data),
      } as any,
      null
    )
    pikkuState(null, 'function', 'meta')['delayedTestRpc'] = {
      name: 'delayedTestRpc',
      sessionless: true,
      permissions: [],
    } as any

    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.scheduleRPC(20, 'delayedTestRpc', {
        runId: 'run-1',
        stepId: 'step-1',
      })
      assert.ok(
        await waitFor(() => calls.length > 0),
        `RPC was never invoked; scheduler errors: ${JSON.stringify(errors)}`
      )
      assert.deepEqual(calls[0], { runId: 'run-1', stepId: 'step-1' })
    } finally {
      await scheduler.close()
    }
  })
})

describe('InMemorySchedulerService start', () => {
  test('starting twice keeps one job per task', async () => {
    const logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      error: () => {},
    }
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    pikkuState(null, 'scheduler', 'tasks').set('nightly', {
      name: 'nightly',
      schedule: '0 0 * * *',
      func: { func: async () => {}, auth: false },
    } as any)

    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.start()
      const first = (scheduler as any).cronJobs.get('nightly')
      assert.ok(first)

      // `pikku dev` starts the scheduler, and an app lifecycle may as well.
      await scheduler.start()
      const jobs = (scheduler as any).cronJobs as Map<string, unknown>
      assert.equal(jobs.size, 1)
      assert.equal(jobs.get('nightly'), first, 'the running job is kept')
    } finally {
      await scheduler.close()
      pikkuState(null, 'scheduler', 'tasks').clear()
    }
  })
})

describe('InMemorySchedulerService getTaskRuns', () => {
  test('records each cron run with its outcome, and the next run', async () => {
    const logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      error: () => {},
    }
    pikkuState(null, 'package', 'singletonServices', { logger } as any)

    const wire = (name: string, func: (...args: any[]) => Promise<void>) => {
      const pikkuFuncId = `scheduler_${name}`
      pikkuState(null, 'scheduler', 'meta')[name] = {
        pikkuFuncId,
        name,
        schedule: '* * * * * *',
      }
      pikkuState(null, 'function', 'meta')[pikkuFuncId] = {
        pikkuFuncId,
        inputSchemaName: null,
        outputSchemaName: null,
        sessionless: true,
      } as any
      addFunction(pikkuFuncId, { func, auth: false } as any)
      pikkuState(null, 'scheduler', 'tasks').set(name, {
        name,
        schedule: '* * * * * *',
        func: { func, auth: false },
      } as any)
    }
    wire('passes', async () => {})
    wire('throws', async () => {
      throw new Error('boom')
    })
    wire('skips', async (_services, _data, { scheduledTask }) => {
      scheduledTask.skip('nothing to do')
    })

    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.start()
      const ran = await waitFor(
        () =>
          ['passes', 'throws', 'skips'].every(
            (name) => (scheduler as any).taskRuns.get(name)?.length > 0
          ),
        3000
      )
      assert.ok(ran)

      const runs = await scheduler.getTaskRuns()
      assert.equal(runs.passes!.lastRun!.status, 'completed')
      assert.equal(runs.passes!.lastRun!.error, null)
      assert.equal(runs.throws!.lastRun!.status, 'failed')
      assert.match(runs.throws!.lastRun!.error!, /boom/)
      assert.equal(runs.skips!.lastRun!.status, 'skipped')
      assert.ok(runs.passes!.nextRun! > runs.passes!.lastRun!.startedAt)
      assert.equal(runs.passes!.history[0], runs.passes!.lastRun)
    } finally {
      await scheduler.close()
      pikkuState(null, 'scheduler', 'tasks').clear()
    }
  })

  test('a delayed RPC fires on the trace it was scheduled with', async () => {
    const logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      error: () => {},
    }
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    let seen: any
    addFunction('tracedRpc', {
      func: async (_services: any, _data: any, wire: any) => {
        seen = wire
      },
      auth: false,
    } as any)
    pikkuState(null, 'function', 'meta')['tracedRpc'] = {
      pikkuFuncId: 'tracedRpc',
      sessionless: true,
    } as any
    pikkuState(null, 'rpc', 'meta')['tracedRpc'] = 'tracedRpc'

    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.scheduleRPC(
        10,
        'tracedRpc',
        {},
        undefined,
        `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`
      )
      assert.ok(await waitFor(() => seen !== undefined))
      assert.equal(seen.trace.traceId, 'a'.repeat(32))
      assert.equal(seen.trace.parentSpanId, 'b'.repeat(16))
    } finally {
      await scheduler.close()
    }
  })

  test('a delayed RPC scheduled with no trace is the root of a new one', async () => {
    const logger = {
      info: () => {},
      warn: () => {},
      error: () => {},
    }
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    let seen: any
    addFunction('untracedRpc', {
      func: async (_services: any, _data: any, wire: any) => {
        seen = wire
      },
      auth: false,
    } as any)
    pikkuState(null, 'function', 'meta')['untracedRpc'] = {
      pikkuFuncId: 'untracedRpc',
      sessionless: true,
    } as any
    pikkuState(null, 'rpc', 'meta')['untracedRpc'] = 'untracedRpc'

    const scheduler = new InMemorySchedulerService()
    try {
      await scheduler.scheduleRPC(10, 'untracedRpc', {})
      assert.ok(await waitFor(() => seen !== undefined))
      assert.match(seen.trace.traceId, /^[0-9a-f]{32}$/)
      assert.equal(seen.trace.parentSpanId, undefined)
    } finally {
      await scheduler.close()
    }
  })
})
