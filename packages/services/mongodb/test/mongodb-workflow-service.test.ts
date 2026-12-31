import { describe, test, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { Collection, MongoClient, type Db } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'

import type { StepState } from '@pikku/core/workflow'
import { MongoDBWorkflowService } from '../src/mongodb-workflow-service.js'
import { InMemoryLeaseService } from '@pikku/core/services'
import { MongoDBWorkflowRunService } from '../src/mongodb-workflow-run-service.js'

let mongod: MongoMemoryServer
let client: MongoClient
let db: Db
let ws: MongoDBWorkflowService
let dbCount = 0
/** Make a run's claim old enough for another call to take over. */
const lapse = (runId: string) =>
  db
    .collection('workflow_runs')
    .updateOne({ _id: runId as any }, { $set: { deletingAt: new Date(0) } })

before(async () => {
  mongod = await MongoMemoryServer.create()
  client = new MongoClient(mongod.getUri())
  await client.connect()
})

after(async () => {
  await client?.close()
  await mongod?.stop()
})

beforeEach(async () => {
  db = client.db(`wf-${++dbCount}`)
  ws = new MongoDBWorkflowService(db, {
    leaseService: new InMemoryLeaseService(),
  })
  await ws.init()
})

const seedStep = async () => {
  const runId = await ws.createRun('flow', {}, false, 'hash', {
    type: 'test',
  } as any)
  const step = await ws.insertStepState(runId, 'step-1', 'rpc.fn', { x: 1 })
  return { runId, step }
}

/** The history rows of a run, oldest first. */
const historyOf = async (runId: string) => ws.getRunHistory(runId)

describe('a step transition reaches the history', () => {
  test('running stamps the attempt it is running', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepRunning(step.stepId)

    const [attempt] = await historyOf(runId)
    assert.equal(attempt!.status, 'running')
    assert.ok(attempt!.runningAt, 'no runningAt, so the step has no duration')
  })

  test('scheduled stamps the attempt it is queueing', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepScheduled(step.stepId)

    const [attempt] = await historyOf(runId)
    assert.equal(
      attempt!.status,
      'scheduled',
      'the history still says pending, so a queued step reads as never dispatched'
    )
    assert.ok(attempt!.scheduledAt, 'no scheduledAt on the queued attempt')
  })

  test('a step that already finished is not put back to scheduled', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepResult(step.stepId, { ok: true })
    await ws.setStepScheduled(step.stepId)

    assert.equal((await ws.getStepState(runId, 'step-1')).status, 'succeeded')
    const [attempt] = await historyOf(runId)
    assert.equal(attempt!.status, 'succeeded')
  })

  test('succeeded carries the result', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepRunning(step.stepId)
    await ws.setStepResult(step.stepId, { ok: true })

    const [attempt] = await historyOf(runId)
    assert.equal(attempt!.status, 'succeeded')
    assert.deepEqual(attempt!.result, { ok: true })
    assert.ok(attempt!.succeededAt)
  })

  test('failed carries the error', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepRunning(step.stepId)
    await ws.setStepError(
      step.stepId,
      Object.assign(new Error('exploded'), {
        name: 'Conflict',
        code: 'BUSY',
        status: 409,
      })
    )

    const [attempt] = await historyOf(runId)
    assert.equal(attempt!.status, 'failed')
    assert.equal(attempt!.error?.message, 'exploded')
    assert.equal(attempt!.error?.name, 'Conflict')
    assert.equal(attempt!.error?.code, 'BUSY')
    assert.equal(attempt!.error?.status, 409)
    assert.deepEqual(
      (await ws.getStepState(runId, 'step-1')).error,
      attempt!.error
    )
    assert.ok(attempt!.failedAt)
  })

  test('a retry writes to the new attempt, leaving the failed one intact', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepRunning(step.stepId)
    await ws.setStepError(step.stepId, new Error('first go'))
    const { error } = await ws.getStepState(runId, 'step-1')
    assert.equal(error?.code, undefined)
    assert.equal(error?.status, undefined)
    await ws.createRetryAttempt(step.stepId, 'pending')
    await ws.setStepRunning(step.stepId)
    await ws.setStepResult(step.stepId, 'second go')

    const history = await historyOf(runId)
    assert.equal(history.length, 2)
    assert.equal(history[0]!.status, 'failed')
    assert.equal(history[0]!.error?.message, 'first go')
    assert.equal(history[1]!.status, 'succeeded')
    assert.equal(history[1]!.result, 'second go')
  })

  test('the step row keeps only its latest outcome', async () => {
    const { runId, step } = await seedStep()

    await ws.setStepError(step.stepId, new Error('first go'))
    await ws.createRetryAttempt(step.stepId, 'pending')
    await ws.setStepResult(step.stepId, 'second go')

    const state = await ws.getStepState(runId, 'step-1')
    assert.equal(state.status, 'succeeded')
    assert.equal(state.result, 'second go')
    assert.equal(state.error, undefined)
    assert.equal(state.attemptCount, 2)
  })
})

/**
 * Dispatch is at-least-once — the relay re-dispatches a step it believes was
 * dropped, and a queue can redeliver a job it already handed out — so the claim
 * is the only thing standing between a duplicate dispatch and a second
 * execution of a side-effecting step.
 */
describe('claiming a step for execution', () => {
  const claim = (runId: string, stepName: string, rpcName = 'rpc.fn') =>
    (ws as any).claimStepForExecution(
      runId,
      stepName,
      rpcName,
      60_000
    ) as Promise<StepState | null>

  const seedRun = () =>
    ws.createRun('flow', {}, false, 'hash', { type: 'test' } as any)

  /** Claim on a lease already over, as a worker that died mid-step leaves it. */
  const claimAndLose = (runId: string, stepName: string) =>
    (ws as any).claimStepForExecution(runId, stepName, 'rpc.fn', -1_000)

  const watchLogs = () => ({
    rerun: mock.method(ws, 'logStepRerun', async () => {}),
    exhausted: mock.method(ws, 'logStepAttemptsExhausted', async () => {}),
  })

  test('taking a step back from a dead worker reports the rerun once', async () => {
    const runId = await seedRun()
    await ws.insertStepState(runId, 's1', 'rpc.fn', {})
    await claimAndLose(runId, 's1')
    const logs = watchLogs()

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])

    assert.equal(claims.filter((c) => c !== null).length, 1)
    assert.deepEqual(
      logs.rerun.mock.calls.map((call) => call.arguments),
      [[runId, 's1', 2]]
    )
    assert.equal(logs.exhausted.mock.callCount(), 0)
  })

  test('a step with no attempts left to lose reports that it failed', async () => {
    const runId = await seedRun()
    await ws.insertStepState(runId, 's1', 'rpc.fn', {}, { retries: 0 })
    await claimAndLose(runId, 's1')
    mock.method(ws, 'resumeWorkflow', async () => {})
    const logs = watchLogs()

    assert.equal(await claim(runId, 's1'), null)

    assert.deepEqual(
      logs.exhausted.mock.calls.map((call) => call.arguments),
      [[runId, 's1', 1]]
    )
    assert.equal(logs.rerun.mock.callCount(), 0)
  })

  test('retrying a step that threw is not reported as a rerun', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(runId, 's1', 'rpc.fn', {})
    await ws.setStepRunning(step.stepId)
    await ws.setStepError(step.stepId, new Error('boom'))
    const logs = watchLogs()

    assert.ok(await claim(runId, 's1'))

    assert.equal(logs.rerun.mock.callCount(), 0)
    assert.equal(logs.exhausted.mock.callCount(), 0)
  })

  test('two dispatches racing for the same pending step: exactly one wins', async () => {
    const runId = await seedRun()
    await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    const winners = claims.filter((c) => c !== null)

    assert.equal(
      winners.length,
      1,
      `both dispatches claimed the step, so a side-effecting step would run twice: ${JSON.stringify(claims)}`
    )
    assert.equal((await ws.getStepState(runId, 's1')).status, 'running')
  })

  test('a step that failed on its last attempt is not claimed again', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(
      runId,
      's1',
      'rpc.fn',
      { x: 1 },
      { retries: 0 }
    )
    await ws.setStepRunning(step.stepId)
    await ws.setStepError(step.stepId, new Error('boom'))

    assert.equal(
      await claim(runId, 's1'),
      null,
      'a redelivered message bought the step an attempt past its limit'
    )
  })

  test('two dispatches racing to retry the same failed step: exactly one wins', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await ws.setStepRunning(step.stepId)
    await ws.setStepError(step.stepId, new Error('boom'))

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    const winners = claims.filter((c) => c !== null)

    assert.equal(
      winners.length,
      1,
      `both dispatches started a retry, so the failed step would be retried twice concurrently: ${JSON.stringify(claims)}`
    )
    assert.equal(
      (await ws.getStepState(runId, 's1')).attemptCount,
      2,
      'the retry raced itself and burned more than one attempt'
    )
  })

  test('two dispatches racing for the same scheduled step: exactly one wins', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await ws.setStepScheduled(step.stepId)

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    const winners = claims.filter((c) => c !== null)

    assert.equal(
      winners.length,
      1,
      `both dispatches claimed the queued step, so a redelivered job would run it a second time: ${JSON.stringify(claims)}`
    )
    assert.equal((await ws.getStepState(runId, 's1')).status, 'running')
  })

  test('a step already claimed is not claimable again', async () => {
    const runId = await seedRun()
    await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    assert.notEqual(await claim(runId, 's1'), null)
    assert.equal(
      await claim(runId, 's1'),
      null,
      'a redelivered job re-claimed a step that is already running'
    )
  })

  test('a succeeded step is not claimable', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await ws.setStepRunning(step.stepId)
    await ws.setStepResult(step.stepId, { ok: true })

    assert.equal(await claim(runId, 's1'), null)
  })

  test('a claim that fails releases the step, so it is retryable', async () => {
    const runId = await seedRun()
    const step = await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    assert.notEqual(await claim(runId, 's1'), null)
    await ws.setStepError(step.stepId, new Error('boom'))

    const retry = await claim(runId, 's1')
    assert.notEqual(
      retry,
      null,
      'the failed step stayed claimed, so it can never be retried'
    )
    assert.equal(retry?.status, 'running')
    assert.equal(retry?.attemptCount, 2)
  })

  test('a claim for a different function than the step was dispatched with is refused', async () => {
    const runId = await seedRun()
    await ws.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    await assert.rejects(() => claim(runId, 's1', 'rpc.other'))
    assert.equal((await ws.getStepState(runId, 's1')).status, 'pending')
  })
})

describe('run state and steps the unwind depends on', () => {
  test('state keys with spaces and punctuation round-trip', async () => {
    const { runId } = await seedStep()

    await ws.updateRunState(runId, 'noCompensate:Charge card.v2', true)
    await ws.updateRunState(runId, 'plain_key', 1)

    assert.deepEqual(await ws.getRunState(runId), {
      'noCompensate:Charge card.v2': true,
      plain_key: 1,
    })
  })

  test('getRunSteps carries the child run and the outcome time', async () => {
    const { runId, step } = await seedStep()
    await ws.setStepChildRunId(step.stepId, 'child-1')
    await ws.setStepRunning(step.stepId)
    await ws.setStepResult(step.stepId, { ok: true })

    const [row] = await ws.getRunSteps(runId)

    assert.equal(row!.childRunId, 'child-1')
    assert.ok(row!.succeededAt, 'the unwind orders steps by when they finished')
  })
})

describe('clearRuns against a status change after selection', () => {
  const wire = { type: 'test' }
  const makeCancelled = async () => {
    const runId = await ws.createRun('wf', {}, false, 'h', wire)
    const step = await ws.insertStepState(runId, 's', 'rpc', {})
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'cancelled')
    await db.collection<{ _id: string }>('workflow_runs').updateOne(
      { _id: runId },
      {
        $set: {
          // Both before the cleanup cutoff and past the cancelled grace
          // period, so the selection picks this run.
          createdAt: new Date(Date.now() - 10 * 86_400_000),
          updatedAt: new Date(Date.now() - 10 * 86_400_000),
        },
      }
    )
    return runId
  }
  /** Run `change` once, right after the selection that picked `runId`. */
  const afterSelection = (
    service: MongoDBWorkflowRunService,
    runId: string,
    change: () => Promise<void>
  ) => {
    const runs = (service as any).storage.runs
    const find = runs.find.bind(runs)
    const state = { changed: false }
    runs.find = (...args: unknown[]) => {
      const cursor = find(...args)
      const toArray = cursor.toArray.bind(cursor)
      cursor.toArray = async () => {
        const selected = await toArray()
        if (!state.changed) {
          state.changed = true
          assert.deepEqual(
            selected.map((row: { _id: string }) => row._id),
            [runId],
            'the selection picked the run before it changed'
          )
          await change()
        }
        return selected
      }
      return cursor
    }
    return state
  }

  test('leaves a run that began compensating, with its steps', async () => {
    const runId = await makeCancelled()
    const service = new MongoDBWorkflowRunService(db)
    const hook = afterSelection(service, runId, () =>
      ws.updateRunStatus(runId, 'compensating')
    )

    const deleted = await service.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 86_400_000),
    })
    assert.equal(deleted, 0)
    assert.ok(hook.changed)
    assert.ok(await service.getRun(runId))
    assert.equal((await service.getRunSteps(runId)).length, 1)
  })

  test('takes a run off the counters once, however many callers delete it', async () => {
    const runId = await makeCancelled()
    const service = new MongoDBWorkflowRunService(db)
    const kept = await ws.createRun('wf', {}, false, 'h', wire)
    const before = await service.getWorkflowSummary({
      since: new Date(Date.now() - 60_000),
    })
    const other = new MongoDBWorkflowRunService(db)
    const hook = afterSelection(service, runId, async () => {
      assert.equal(await other.deleteRun(runId), true)
    })
    const deleted = await service.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 86_400_000),
    })
    assert.equal(deleted, 0, 'the other caller removed it')
    assert.ok(hook.changed)
    const after = await service.getWorkflowSummary({
      since: new Date(Date.now() - 60_000),
    })
    assert.equal(after[0]!.storage!.runs, before[0]!.storage!.runs - 1)
    assert.ok(await service.getRun(kept))
  })
})

describe('deleting a run is retryable until its children are gone', () => {
  const stored = async () => {
    const [sum] = await db
      .collection('workflow_storage')
      .aggregate([
        {
          $group: {
            _id: null,
            bytes: { $sum: '$bytes' },
            runs: { $sum: '$runs' },
          },
        },
      ])
      .toArray()
    return { bytes: sum?.bytes ?? 0, runs: sum?.runs ?? 0 }
  }

  test('a failed child delete leaves a claimed run the next call finishes', async () => {
    const original = Collection.prototype.deleteMany
    const { runId, step } = await seedStep()
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'completed', { done: true })
    const before = await stored()
    assert.equal(before.runs, 1)

    let failed = false
    const spy = mock.method(
      Collection.prototype,
      'deleteMany',
      async function (this: Collection, ...args: unknown[]) {
        if (!failed && this.collectionName === 'workflow_step_history') {
          failed = true
          throw new Error('history delete failed')
        }
        return (original as any).apply(this, args)
      }
    )
    const runService = new MongoDBWorkflowRunService(db)
    try {
      await assert.rejects(runService.deleteRun(runId), /history delete failed/)
    } finally {
      spy.mock.restore()
    }

    assert.equal(
      await runService.getRun(runId),
      null,
      'a claimed run is hidden'
    )
    assert.equal(await db.collection('workflow_step').countDocuments(), 1)
    assert.equal((await stored()).runs, 1, 'nothing uncounted yet')
    await assert.rejects(
      ws.createRun('flow', {}, false, 'hash', { type: 'test' } as any, {
        runId,
      }),
      'the id stays reserved while cleanup is unfinished'
    )

    assert.equal(
      await runService.deleteRun(runId),
      false,
      'the claim is still within its lease'
    )
    await lapse(runId)
    assert.equal(await runService.deleteRun(runId), true)
    assert.equal(await runService.deleteRun(runId), false)
    assert.equal(await db.collection('workflow_step').countDocuments(), 0)
    assert.equal(
      await db.collection('workflow_step_history').countDocuments(),
      0
    )
    assert.deepEqual(await stored(), { bytes: 0, runs: 0 })
  })

  test('clearRuns finishes a claimed run whatever its status, once', async () => {
    const { runId } = await seedStep()
    // Still running, and newer than `olderThan`: only the claim makes it eligible.
    await db
      .collection('workflow_runs')
      .updateOne(
        { _id: runId as any },
        { $set: { deletingAt: new Date(0), deletingBy: 'dead-cleaner' } }
      )
    const runService = new MongoDBWorkflowRunService(db)
    const cleared = await runService.clearRuns({
      workflowName: 'flow',
      olderThan: new Date(Date.now() - 60_000),
    })
    assert.equal(cleared, 1)
    assert.equal(await db.collection('workflow_step').countDocuments(), 0)
    assert.deepEqual(await stored(), { bytes: 0, runs: 0 })
    assert.equal(
      await runService.clearRuns({
        workflowName: 'flow',
        olderThan: new Date(Date.now() - 60_000),
      }),
      0
    )
  })
})

describe('two cleaners on one run', () => {
  test('the one that lost its claim stops, and the reused id keeps its steps', async () => {
    const original = Collection.prototype.deleteMany
    const { runId, step } = await seedStep()
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'completed', {})

    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let paused!: () => void
    const reached = new Promise<void>((resolve) => (paused = resolve))
    let first = true
    const spy = mock.method(
      Collection.prototype,
      'deleteMany',
      async function (this: Collection, ...args: unknown[]) {
        if (first && this.collectionName === 'workflow_step_history') {
          first = false
          paused()
          await gate
        }
        return (original as any).apply(this, args)
      }
    )
    const slow = new MongoDBWorkflowRunService(db)
    const slowDelete = slow.deleteRun(runId)
    await reached
    await lapse(runId)
    // The slow cleaner's lease has lapsed: another call takes the run over,
    // finishes it, and the id is reused.
    const fast = new MongoDBWorkflowRunService(db)
    assert.equal(await fast.deleteRun(runId), true)
    const reused = await ws.createRun(
      'flow',
      {},
      false,
      'hash',
      {
        type: 'test',
      } as any,
      { runId }
    )
    const newStep = await ws.insertStepState(reused, 'step-1', 'rpc.fn', {
      x: 2,
    })
    release()
    assert.equal(await slowDelete, false, 'the slow cleaner deleted nothing')
    spy.mock.restore()

    assert.ok(await fast.getRun(runId), 'the new run is still there')
    assert.equal(
      (await ws.getStepState(runId, 'step-1')).stepId,
      newStep.stepId
    )
  })

  test('a claim whose lease has lapsed is taken over, and a live one is not', async () => {
    const { runId } = await seedStep()
    await ws.updateRunStatus(runId, 'completed', {})
    await db.collection('workflow_runs').updateOne(
      { _id: runId as any },
      {
        $set: {
          deletingAt: new Date(Date.now() + 3_600_000),
          deletingBy: 'other-cleaner',
        },
      }
    )
    const runService = new MongoDBWorkflowRunService(db)
    assert.equal(await runService.deleteRun(runId), false)
    assert.equal(await db.collection('workflow_step').countDocuments(), 1)
    await lapse(runId)
    assert.equal(await runService.deleteRun(runId), true)
    assert.equal(await db.collection('workflow_step').countDocuments(), 0)
  })
})

describe('a cleaner that stalls between claiming a run and finding its steps', () => {
  test('cannot take the steps of a run that reused the id', async () => {
    const { runId, step } = await seedStep()
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'completed', {})

    const original = Collection.prototype.find
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let paused!: () => void
    const reached = new Promise<void>((resolve) => (paused = resolve))
    let first = true
    const spy = mock.method(
      Collection.prototype,
      'find',
      function (this: Collection, ...args: any[]) {
        const cursor = (original as any).apply(this, args)
        if (first && this.collectionName === 'workflow_step') {
          first = false
          const toArray = cursor.toArray.bind(cursor)
          cursor.toArray = async () => {
            paused()
            await gate
            return toArray()
          }
        }
        return cursor
      }
    )
    const stale = new MongoDBWorkflowRunService(db)
    const staleDelete = stale.deleteRun(runId)
    await reached
    await lapse(runId)
    const other = new MongoDBWorkflowRunService(db)
    assert.equal(await other.deleteRun(runId), true)
    const reused = await ws.createRun(
      'flow',
      {},
      false,
      'hash',
      { type: 'test' } as any,
      { runId }
    )
    const newStep = await ws.insertStepState(reused, 'step-1', 'rpc.fn', {
      x: 2,
    })
    release()
    assert.equal(await staleDelete, false)
    spy.mock.restore()

    assert.ok(await other.getRun(runId))
    assert.equal(
      (await ws.getStepState(runId, 'step-1')).stepId,
      newStep.stepId
    )
  })

  test('cannot take the untagged steps an older worker wrote for a run that reused the id', async () => {
    const { runId, step } = await seedStep()
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'completed', {})

    const original = Collection.prototype.find
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let paused!: () => void
    const reached = new Promise<void>((resolve) => (paused = resolve))
    let first = true
    const spy = mock.method(
      Collection.prototype,
      'find',
      function (this: Collection, ...args: any[]) {
        const cursor = (original as any).apply(this, args)
        if (first && this.collectionName === 'workflow_step') {
          first = false
          const toArray = cursor.toArray.bind(cursor)
          cursor.toArray = async () => {
            paused()
            await gate
            return toArray()
          }
        }
        return cursor
      }
    )
    const stale = new MongoDBWorkflowRunService(db)
    const staleDelete = stale.deleteRun(runId)
    await reached
    await lapse(runId)
    const other = new MongoDBWorkflowRunService(db)
    assert.equal(await other.deleteRun(runId), true)
    const reused = await ws.createRun(
      'flow',
      {},
      false,
      'hash',
      { type: 'test' } as any,
      { runId }
    )
    const newStep = await ws.insertStepState(reused, 'step-1', 'rpc.fn', {
      x: 2,
    })
    // An older worker stamps no incarnation, and its clock can be far behind.
    await db.collection('workflow_step').updateOne(
      { _id: newStep.stepId as any },
      {
        $unset: { incarnation: '' },
        $set: { createdAt: new Date(0) },
      }
    )
    release()
    assert.equal(await staleDelete, false)
    spy.mock.restore()

    assert.ok(await other.getRun(runId))
    assert.equal(
      (await ws.getStepState(runId, 'step-1')).stepId,
      newStep.stepId
    )
  })
})

describe('a cursor with a date that is not one', () => {
  test('is refused', async () => {
    const runService = new MongoDBWorkflowRunService(db)
    const forged = Buffer.from(
      JSON.stringify(['createdAt', 'desc', ['not-a-date', 'x']])
    ).toString('base64url')
    await assert.rejects(
      runService.listRunPage({
        workflowName: 'flow',
        sort: { column: 'createdAt', direction: 'desc' },
        cursor: forged,
      } as any),
      /cursor/
    )
  })
})

describe('a cancelled run within its grace period', () => {
  test('is left alone until the grace has passed', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    await ws.updateRunStatus(runId, 'cancelled')
    const runService = new MongoDBWorkflowRunService(db)
    const options = {
      workflowName: 'flow',
      olderThan: new Date(Date.now() + 60_000),
    }
    assert.equal(await runService.clearRuns(options), 0)
    await db
      .collection('workflow_runs')
      .updateOne(
        { _id: runId as any },
        { $set: { updatedAt: new Date(Date.now() - 10 * 60_000) } }
      )
    assert.equal(await runService.clearRuns(options), 1)
  })
})

describe('a claimed run is frozen', () => {
  test('a status write after the claim is dropped, and cleanup completes', async () => {
    const { runId } = await seedStep()
    await ws.updateRunStatus(runId, 'completed', {})
    await db
      .collection('workflow_runs')
      .updateOne(
        { _id: runId as any },
        { $set: { deletingAt: new Date(0), deletingBy: 'dead-cleaner' } }
      )

    await ws.updateRunStatus(runId, 'compensating' as any)
    await ws.updateRunState(runId, 'late', 1)
    const doc = await db
      .collection('workflow_runs')
      .findOne({ _id: runId as any })
    assert.equal(doc!.status, 'completed')
    assert.equal(doc!.state?.late, undefined)
    assert.deepEqual(await ws.getRunState(runId), {})

    const runService = new MongoDBWorkflowRunService(db)
    assert.equal(await runService.deleteRun(runId), true)
    assert.equal(await db.collection('workflow_runs').countDocuments(), 0)
    assert.equal(await db.collection('workflow_step').countDocuments(), 0)
  })
})

describe('storage accounting never fails a write', () => {
  test('an input JSON cannot spell is stored anyway', async () => {
    const runId = await ws.createRun('flow', { n: 1n }, false, 'hash', {
      type: 'test',
    } as any)
    assert.ok(await ws.getRun(runId))
  })
})

describe('listing runs', () => {
  test('an empty status list selects no runs', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    await ws.updateRunStatus(runId, 'completed', {})
    const runService = new MongoDBWorkflowRunService(db)
    const page = await runService.listRunPage({
      workflowName: 'flow',
      statuses: [],
    })
    assert.deepEqual(page.rows, [])
    assert.equal(page.totalCount, 0)
    assert.equal(
      (await runService.listRunPage({ workflowName: 'flow' })).rows.length,
      1
    )
  })

  test('the duration key follows every update of the run', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await ws.updateRunState(runId, 'k', 1)
    const doc = await db
      .collection('workflow_runs')
      .findOne({ _id: runId as any })
    assert.equal(
      doc!.durationMs,
      doc!.updatedAt.getTime() - doc!.createdAt.getTime()
    )
    assert.ok(doc!.durationMs > 0)
  })
})

describe('a step written while a cleanup claims its run', () => {
  const stepsOf = (runId: string) =>
    db
      .collection('workflow_step')
      .find({ workflowRunId: runId } as any)
      .toArray()

  test('a claimed run takes no new step', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    await db
      .collection('workflow_runs')
      .updateOne({ _id: runId as any }, { $set: { deletingAt: new Date() } })

    await assert.rejects(
      ws.insertStepState(runId, 'late', 'rpc.fn', {}),
      /Workflow run not found/
    )
    assert.equal((await stepsOf(runId)).length, 0)
  })

  test('a claim set between the read and the insert removes the step and its history', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    const steps = (ws as any).steps as Collection
    const insertOne = steps.insertOne.bind(steps)
    const spy = mock.method(steps, 'insertOne', async (...args: any[]) => {
      // The cleanup claims the run after the step insert read its incarnation.
      await db
        .collection('workflow_runs')
        .updateOne({ _id: runId as any }, { $set: { deletingAt: new Date() } })
      return (insertOne as any)(...args)
    })
    try {
      await assert.rejects(
        ws.insertStepState(runId, 'late', 'rpc.fn', {}),
        /Workflow run not found/
      )
    } finally {
      spy.mock.restore()
    }
    assert.equal(spy.mock.callCount(), 1)
    assert.equal((await stepsOf(runId)).length, 0, 'the stale step is removed')
    assert.equal(
      await db.collection('workflow_step_history').countDocuments(),
      0,
      'and so is its history'
    )
  })

  test('a step of a reused id written for the old instance is removed', async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    } as any)
    const steps = (ws as any).steps as Collection
    const insertOne = steps.insertOne.bind(steps)
    const spy = mock.method(steps, 'insertOne', async (...args: any[]) => {
      // The old run is deleted and its id recreated before the insert lands.
      await db
        .collection('workflow_runs')
        .updateOne(
          { _id: runId as any },
          { $set: { incarnation: 'a-new-instance' } }
        )
      return (insertOne as any)(...args)
    })
    try {
      await assert.rejects(
        ws.insertStepState(runId, 'late', 'rpc.fn', {}),
        /Workflow run not found/
      )
    } finally {
      spy.mock.restore()
    }
    assert.equal((await stepsOf(runId)).length, 0)
    // The new instance can still take a step of the same name.
    await ws.insertStepState(runId, 'late', 'rpc.fn', {})
    assert.equal((await stepsOf(runId)).length, 1)
  })
})

describe('steps written by a version that did not stamp an incarnation', () => {
  test('are deleted with a run that has one', async () => {
    const { runId, step } = await seedStep()
    // As an older worker writes it during a rolling upgrade: no incarnation.
    await db
      .collection('workflow_step')
      .updateOne({ _id: step.stepId as any }, { $unset: { incarnation: '' } })
    await ws.setStepResult(step.stepId, { ok: true })
    await ws.updateRunStatus(runId, 'completed', { done: true })

    const service = new MongoDBWorkflowRunService(db)
    assert.equal(await service.deleteRun(runId), true)
    assert.equal(
      await db
        .collection('workflow_step')
        .countDocuments({ workflowRunId: runId }),
      0
    )
    assert.equal(
      await db
        .collection('workflow_step_history')
        .countDocuments({ workflowStepId: step.stepId }),
      0
    )
  })
})
