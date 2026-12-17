import { describe, test, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { MongoClient, type Db } from 'mongodb'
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
    await db
      .collection<{ _id: string }>('workflow_runs')
      .updateOne(
        { _id: runId },
        { $set: { createdAt: new Date(Date.now() - 10 * 86_400_000) } }
      )
    return runId
  }
  const afterSelection = (
    service: MongoDBWorkflowRunService,
    change: () => Promise<void>
  ) => {
    const runs = (service as any).storage.runs
    const find = runs.find.bind(runs)
    runs.find = (...args: unknown[]) => {
      const cursor = find(...args)
      const toArray = cursor.toArray.bind(cursor)
      cursor.toArray = async () => {
        const selected = await toArray()
        await change()
        return selected
      }
      return cursor
    }
  }

  test('leaves a run that began compensating, with its steps', async () => {
    const runId = await makeCancelled()
    const service = new MongoDBWorkflowRunService(db)
    afterSelection(service, () => ws.updateRunStatus(runId, 'compensating'))

    const deleted = await service.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 86_400_000),
    })
    assert.equal(deleted, 0)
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
    afterSelection(service, async () => {
      assert.equal(await other.deleteRun(runId), true)
    })
    const deleted = await service.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 86_400_000),
    })
    assert.equal(deleted, 0, 'the other caller removed it')
    const after = await service.getWorkflowSummary({
      since: new Date(Date.now() - 60_000),
    })
    assert.equal(after[0]!.storage!.runs, before[0]!.storage!.runs - 1)
    assert.ok(await service.getRun(kept))
  })
})
