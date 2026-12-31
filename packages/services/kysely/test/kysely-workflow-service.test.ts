import { describe, test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect, sql } from 'kysely'
import Database from 'better-sqlite3'

import type { StepState, WorkflowServiceOptions } from '@pikku/core/workflow'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { SerializePlugin } from '../src/serialize-plugin.js'
import { KyselyWorkflowService } from '../src/kysely-workflow-service.js'
import { InMemoryLeaseService } from '@pikku/core/services'
import { applyPikkuSchemas, workflowSchema } from '../src/schema/index.js'

let db: Kysely<KyselyPikkuDB>
let service: KyselyWorkflowService
let queries: string[]

/**
 * Every statement the service issues, so a test can assert on round-trip count
 * rather than on wall-clock — the only measure that stays stable in CI.
 */
const createDb = () => {
  queries = []
  return new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
    log: (event) => {
      if (event.level === 'query') {
        queries.push(event.query.sql)
      }
    },
  })
}

beforeEach(async () => {
  db = createDb()
  await applyPikkuSchemas(db, [workflowSchema])
  service = new KyselyWorkflowService(db, {
    wireQueues: false,
    leaseService: new InMemoryLeaseService(),
  } as WorkflowServiceOptions)
  await service.init()
})

afterEach(async () => {
  await db.destroy()
})

const listIndexes = async (table: string): Promise<string[]> => {
  const rows = await sql<{
    name: string
  }>`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ${table} AND name NOT LIKE 'sqlite_%'`.execute(
    db
  )
  return rows.rows.map((r) => r.name)
}

const indexedColumns = async (indexName: string): Promise<string[]> => {
  const rows = await sql<{
    name: string
  }>`SELECT name FROM pragma_index_info(${indexName})`.execute(db)
  return rows.rows.map((r) => r.name)
}

const seedRun = (name = 'wf') =>
  service.createRun(name, { foo: 1 }, false, 'hash1', {
    type: 'internal',
  } as any)

describe('KyselyWorkflowService — schema indexes', () => {
  test('workflow_step_history is indexed by its step, the column every hot query filters on', async () => {
    const indexes = await listIndexes('workflow_step_history')
    assert.notEqual(
      indexes.length,
      0,
      'workflow_step_history has no indexes; the attempt-count subquery and the latest-attempt lookup both seq-scan it'
    )

    const columnsPerIndex = await Promise.all(
      indexes.map((name) => indexedColumns(name))
    )
    assert.ok(
      columnsPerIndex.some((cols) => cols[0] === 'workflow_step_id'),
      `expected an index led by workflow_step_id, got ${JSON.stringify(columnsPerIndex)}`
    )
  })

  test('the step-history index also orders by created_at, so the latest attempt is a lookup not a sort', async () => {
    const indexes = await listIndexes('workflow_step_history')
    const columnsPerIndex = await Promise.all(
      indexes.map((name) => indexedColumns(name))
    )
    assert.ok(
      columnsPerIndex.some(
        (cols) => cols[0] === 'workflow_step_id' && cols[1] === 'created_at'
      ),
      `expected a (workflow_step_id, created_at) index, got ${JSON.stringify(columnsPerIndex)}`
    )
  })

  test('workflow_runs is indexed for the status + recency listing', async () => {
    const indexes = await listIndexes('workflow_runs')
    const columnsPerIndex = await Promise.all(
      indexes.map((name) => indexedColumns(name))
    )
    assert.ok(
      columnsPerIndex.some((cols) => cols.includes('status')),
      `expected an index covering status, got ${JSON.stringify(columnsPerIndex)}`
    )
  })

  test('workflow_step is indexed for the per-run status scan the graph runner does every tick', async () => {
    const indexes = await listIndexes('workflow_step')
    const columnsPerIndex = await Promise.all(
      indexes.map((name) => indexedColumns(name))
    )
    assert.ok(
      columnsPerIndex.some(
        (cols) => cols[0] === 'workflow_run_id' && cols.includes('status')
      ),
      `expected a (workflow_run_id, status) index, got ${JSON.stringify(columnsPerIndex)}`
    )
  })

  test('workflow_versions is indexed for the version lookup', async () => {
    const indexes = await listIndexes('workflow_versions')
    assert.notEqual(
      indexes.length,
      0,
      'workflow_versions is queried on every version-mismatch replay with no index'
    )
  })

  test('init() is idempotent — a second boot does not throw on existing indexes', async () => {
    // A fresh instance, because `init()` returns at its `initialized` guard on
    // the same one — so calling it twice re-issues no DDL and never exercises
    // the duplicate-index path this is here to cover.
    await new KyselyWorkflowService(db, {
      wireQueues: false,
      leaseService: new InMemoryLeaseService(),
    } as WorkflowServiceOptions).init()

    const indexes = await listIndexes('workflow_step_history')
    assert.ok(indexes.length > 0)
  })
})

/**
 * A step transition writes the step row and its history row, and nothing else.
 * BEGIN/COMMIT are excluded: they are the price of writing the pair atomically,
 * and counting them would make the assertion about transaction framing rather
 * than about the work being done.
 */
const dataStatements = () =>
  queries.filter((q) => !/^\s*(begin|commit|rollback)/i.test(q))

describe('KyselyWorkflowService — step transition round-trips', () => {
  const transitions: Array<[string, (stepId: string) => Promise<void>]> = [
    ['setStepRunning', (id) => service.setStepRunning(id)],
    ['setStepResult', (id) => service.setStepResult(id, { ok: true })],
    ['setStepError', (id) => service.setStepError(id, new Error('boom'))],
  ]

  for (const [name, run] of transitions) {
    test(`${name} writes two rows and reads none`, async () => {
      const runId = await seedRun()
      const step = await service.insertStepState(runId, 's1', 'rpc.fn', {
        x: 1,
      })

      queries.length = 0
      await run(step.stepId)

      const statements = dataStatements()
      assert.equal(
        statements.length,
        2,
        `${name} issued ${statements.length} statements:\n${statements.join('\n')}`
      )
      assert.ok(
        statements.every((q) => /^\s*update/i.test(q)),
        `${name} still reads before it writes — the latest-attempt lookup used to sort an unindexed history table:\n${statements.join('\n')}`
      )
    })

    test(`${name} writes both rows atomically`, async () => {
      const runId = await seedRun()
      const step = await service.insertStepState(runId, 's1', 'rpc.fn', {
        x: 1,
      })

      queries.length = 0
      await run(step.stepId)

      assert.ok(
        /^\s*begin/i.test(queries[0] ?? ''),
        `${name} wrote the step and its history outside a transaction; a crash between them leaves the two disagreeing`
      )
      assert.ok(/^\s*commit/i.test(queries.at(-1) ?? ''))
    })
  }
})

describe('KyselyWorkflowService — a new attempt is not the old attempt’s child', () => {
  test('a retry after a failure starts with no child run', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'child-flow', {})
    await service.setStepChildRunId(step.stepId, 'first-attempt-child')
    await service.setStepError(step.stepId, new Error('child failed'))

    await service.createRetryAttempt(step.stepId, 'pending')

    assert.equal(
      (await service.getStepState(runId, 's1')).childRunId,
      undefined,
      'the retry would be taken for a step that is already waiting on a child'
    )
  })

  test('taking a step back from a lapsed lease starts with no child run', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', {})
    await (service as any).claimStepForExecution(runId, 's1', 'rpc.fn', -1_000)
    await service.setStepChildRunId(step.stepId, 'dead-worker-child')

    await (service as any).claimStepForExecution(runId, 's1', 'rpc.fn', 60_000)

    assert.equal(
      (await service.getStepState(runId, 's1')).childRunId,
      undefined
    )
  })

  test('a step that is only waiting keeps its child run', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'child-flow', {})
    await service.setStepChildRunId(step.stepId, 'child-run')
    await service.setStepResult(step.stepId, 'done')

    assert.equal(
      (await service.getStepState(runId, 's1')).childRunId,
      'child-run'
    )
  })
})

describe('KyselyWorkflowService — a step read carries its child run', () => {
  test('getStepState returns the child run a step was linked to', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'child-flow', {})
    await service.setStepChildRunId(step.stepId, 'child-run')

    assert.equal(
      (await service.getStepState(runId, 's1')).childRunId,
      'child-run'
    )
  })

  test('the whole-run read returns it too, so a replay snapshot cannot drift', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'child-flow', {})
    await service.setStepChildRunId(step.stepId, 'child-run')

    const steps = (await service.listStepStates(runId)) ?? []

    assert.equal(
      steps.find((candidate) => candidate.stepName === 's1')?.childRunId,
      'child-run'
    )
  })

  test('a step with no child has none', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 's1', 'rpc.fn', {})

    assert.equal(
      (await service.getStepState(runId, 's1')).childRunId,
      undefined
    )
  })
})

describe('KyselyWorkflowService — step transitions stay consistent', () => {
  test('setStepResult writes the step row and its history row together', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepRunning(step.stepId)
    await service.setStepResult(step.stepId, { ok: true })

    const state = await service.getStepState(runId, 's1')
    assert.equal(state.status, 'succeeded')
    assert.deepEqual(state.result, { ok: true })

    const history = await service.getRunHistory(runId)
    const latest = history.at(-1)
    assert.equal(
      latest?.status,
      'succeeded',
      'the step row says succeeded but its latest history row does not'
    )
    assert.deepEqual(latest?.result, { ok: true })
    assert.ok(latest?.succeededAt, 'succeededAt was not stamped on history')
  })

  test('setStepError records the failure on both the step and its history', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepRunning(step.stepId)
    await service.setStepError(
      step.stepId,
      Object.assign(new Error('boom'), {
        name: 'Conflict',
        code: 'BUSY',
        status: 409,
      })
    )

    const state = await service.getStepState(runId, 's1')
    assert.equal(state.status, 'failed')
    assert.equal(state.error?.message, 'boom')
    assert.equal(state.error?.name, 'Conflict')
    assert.equal(state.error?.code, 'BUSY')
    assert.equal(state.error?.status, 409)

    const history = await service.getRunHistory(runId)
    const latest = history.at(-1)
    assert.equal(latest?.status, 'failed')
    assert.equal(latest?.error?.message, 'boom')
    assert.deepEqual(latest?.error, state.error)
    assert.ok(latest?.failedAt, 'failedAt was not stamped on history')
  })

  test('a same-millisecond retry resolves the retry attempt, not the failed one', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepRunning(step.stepId)
    await service.setStepError(step.stepId, new Error('first'))

    // No delay: both history rows land in the same millisecond, so created_at
    // alone cannot say which is newest.
    const retry = await service.createRetryAttempt(step.stepId, 'running')
    await service.setStepResult(retry.stepId, { ok: true })

    const history = await service.getRunHistory(runId)
    assert.equal(
      history.length,
      2,
      'expected one attempt row plus one retry row'
    )
    assert.deepEqual(
      history.map((h) => h.status),
      ['failed', 'succeeded'],
      `the retry resolved the wrong history row: ${JSON.stringify(
        history.map((h) => h.status)
      )}`
    )
  })
})

describe('KyselyWorkflowService — attempt counting', () => {
  test('attemptCount tracks retries', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    assert.equal((await service.getStepState(runId, 's1')).attemptCount, 1)

    await service.setStepError(step.stepId, new Error('one'))
    await service.createRetryAttempt(step.stepId, 'running')
    assert.equal((await service.getStepState(runId, 's1')).attemptCount, 2)

    await service.setStepError(step.stepId, new Error('two'))
    const third = await service.createRetryAttempt(step.stepId, 'running')
    assert.equal(third.attemptCount, 3)
    assert.equal((await service.getStepState(runId, 's1')).attemptCount, 3)
  })

  test('reading a step does not touch the history table', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    queries.length = 0
    await service.getStepState(runId, 's1')
    assert.ok(
      !queries.join('\n').includes('workflow_step_history'),
      `the hottest read in the engine still aggregates over the history table:\n${queries.join('\n')}`
    )
  })

  test('a replay reads every step of a run in one query', async () => {
    const runId = await seedRun()
    for (let i = 0; i < 6; i++) {
      await service.insertStepState(runId, `s${i}`, 'rpc.fn', { i })
    }

    queries.length = 0
    const steps = await (service as any).listStepStates(runId)
    assert.equal(steps.length, 6)
    assert.equal(
      queries.length,
      1,
      `expected one query for the whole run, got ${queries.length}`
    )
    assert.deepEqual(steps.map((s: any) => s.stepName).sort(), [
      's0',
      's1',
      's2',
      's3',
      's4',
      's5',
    ])
  })

  // A replay decides from this snapshot whether a `running` step still has a
  // worker on it. Without its lease the step reads as never claimed, and is
  // scheduled and dispatched again while the first worker is still running it.
  test('a replay reads a step exactly as getStepState does, lease included', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 'charge', 'charge:card', {})
    const claimed = await (service as any).claimStepForExecution(
      runId,
      'charge',
      'charge:card',
      60_000
    )
    assert.ok(claimed)

    const [replayed] = await (service as any).listStepStates(runId)
    const { stepName, ...snapshot } = replayed
    assert.equal(stepName, 'charge')
    assert.ok(
      snapshot.leaseExpiresAt,
      "the replay lost the running step's lease"
    )
    assert.deepEqual(snapshot, await service.getStepState(runId, 'charge'))
  })
})

describe('KyselyWorkflowService — crash recovery queries', () => {
  const longAgo = () => new Date(Date.now() + 60_000)

  test('a step running with no lease and no child run does not hold its run out of the sweep', async () => {
    const runId = await seedRun()
    const { stepId } = await service.insertStepState(
      runId,
      'charge',
      'charge:card',
      {}
    )
    await service.setStepRunning(stepId)

    assert.deepEqual(await (service as any).findStalledRunIds(longAgo(), 10), [
      runId,
    ])
  })

  test('a step parked on a child run does', async () => {
    const runId = await seedRun()
    const { stepId } = await service.insertStepState(
      runId,
      'child',
      'childWorkflow',
      {}
    )
    await service.setStepRunning(stepId)
    await service.setStepChildRunId(stepId, 'child-run')

    assert.deepEqual(
      await (service as any).findStalledRunIds(longAgo(), 10),
      []
    )
  })

  describe('a step waiting on a sub-workflow', () => {
    const waitingOn = async (
      settle?: (childRunId: string) => Promise<void>
    ) => {
      const parentRunId = await seedRun('parent')
      const childRunId = await seedRun('child')
      const { stepId } = await service.insertStepState(
        parentRunId,
        'Child',
        'child',
        {}
      )
      await service.setStepRunning(stepId)
      await service.setStepChildRunId(stepId, childRunId)
      await settle?.(childRunId)
      return parentRunId
    }
    const stalled = () => (service as any).findStalledRunIds(longAgo(), 10)

    for (const status of [
      'completed',
      'failed',
      'cancelled',
      'compensated',
      'compensation_failed',
    ] as const) {
      test(`a ${status} sub-workflow no longer holds its parent out of the sweep`, async () => {
        const parentRunId = await waitingOn((childRunId) =>
          service.updateRunStatus(childRunId, status)
        )

        assert.ok(
          (await stalled()).includes(parentRunId),
          'the parent waits forever on a sub-workflow that is over'
        )
      })
    }

    test('a sub-workflow still running does', async () => {
      const parentRunId = await waitingOn()

      assert.ok(!(await stalled()).includes(parentRunId))
    })

    test('a sub-workflow being unwound does', async () => {
      const parentRunId = await waitingOn((childRunId) =>
        service.updateRunStatus(childRunId, 'compensating')
      )

      assert.ok(!(await stalled()).includes(parentRunId))
    })
  })

  test('scheduled steps come back from live runs only, oldest first, by the page', async () => {
    const live = await seedRun()
    const first = await service.insertStepState(live, 'Sleep', null, {
      duration: 1000,
    })
    await service.setStepScheduled(first.stepId)
    await db
      .updateTable('workflowStep')
      .set({ updatedAt: new Date(0) })
      .where('workflowStepId', '=', first.stepId)
      .execute()
    const second = await service.insertStepState(
      live,
      'Work',
      'work',
      {
        a: 1,
      },
      { retries: 3, retryDelay: '1s' }
    )
    await service.setStepScheduled(second.stepId)

    const done = await seedRun('done')
    const settled = await service.insertStepState(done, 'Sleep', null, {
      duration: 1000,
    })
    await service.setStepScheduled(settled.stepId)
    await service.updateRunStatus(done, 'completed')

    const find = (limit: number, offset: number) =>
      (service as any).findScheduledSteps(limit, offset)
    const [oldest, newest] = await find(10, 0)
    assert.equal(oldest.stepId, first.stepId)
    assert.equal(oldest.rpcName, null)
    assert.deepEqual(oldest.data, { duration: 1000 })
    assert.equal(oldest.scheduledAt.getTime(), 0)
    assert.equal(newest.stepId, second.stepId)
    assert.equal(newest.retries, 3)
    assert.equal(newest.retryDelay, '1s')
    assert.deepEqual(
      (await find(1, 1)).map((step: { stepId: string }) => step.stepId),
      [second.stepId]
    )
    assert.equal((await find(10, 2)).length, 0)
  })
})

describe('KyselyWorkflowService — run state writes', () => {
  test('concurrent updateRunState calls for different keys do not clobber each other', async () => {
    const runId = await seedRun('wf2')

    await Promise.all([
      service.updateRunState(runId, 'alpha', 1),
      service.updateRunState(runId, 'beta', 2),
      service.updateRunState(runId, 'gamma', 3),
    ])

    assert.deepEqual(
      await service.getRunState(runId),
      { alpha: 1, beta: 2, gamma: 3 },
      'a concurrent read-modify-write over the whole state blob lost a key'
    )
  })

  test('updateRunState costs a single statement', async () => {
    const runId = await seedRun('wf3')
    queries.length = 0
    await service.updateRunState(runId, 'alpha', 1)
    assert.ok(
      queries.length <= 1,
      `updateRunState issued ${queries.length} statements:\n${queries.join('\n')}`
    )
  })

  test('updateRunState still replaces an existing key', async () => {
    const runId = await seedRun('wf4')
    await service.updateRunState(runId, 'alpha', 1)
    await service.updateRunState(runId, 'alpha', { nested: true })
    assert.deepEqual(await service.getRunState(runId), {
      alpha: { nested: true },
    })
  })

  test('values keep their JSON type instead of becoming strings', async () => {
    const runId = await seedRun('wf5')

    await service.updateRunState(runId, 'empty', [])
    await service.updateRunState(runId, 'zero', 0)
    await service.updateRunState(runId, 'no', false)
    await service.updateRunState(runId, 'nothing', null)
    await service.updateRunState(runId, 'deep', { a: [1, { b: true }] })

    assert.deepEqual(await service.getRunState(runId), {
      empty: [],
      zero: 0,
      no: false,
      nothing: null,
      deep: { a: [1, { b: true }] },
    })
  })

  test('a key containing a dot stays one key', async () => {
    const runId = await seedRun('wf6')

    await service.updateRunState(runId, 'a.b', 'flat')

    assert.deepEqual(
      await service.getRunState(runId),
      { 'a.b': 'flat' },
      'the key was read as a nested path instead of a literal name'
    )
  })

  test('a key containing a quote does not break the statement', async () => {
    const runId = await seedRun('wf7')

    await service.updateRunState(runId, 'it\'s "quoted"', 1)

    assert.deepEqual(await service.getRunState(runId), { 'it\'s "quoted"': 1 })
  })
})

/**
 * A step whose `current_attempt` is NULL addresses no history row, so the
 * history half of a transition silently writes nothing while the step half
 * commits — the divergence the transaction exists to prevent.
 */
describe('KyselyWorkflowService — a transition that addresses no history row', () => {
  const orphanStep = async () => {
    const runId = await seedRun('wf-orphan')
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await sql`UPDATE workflow_step SET current_attempt = NULL WHERE workflow_step_id = ${step.stepId}`.execute(
      db
    )
    return { runId, step }
  }

  test('the history still records the outcome', async () => {
    const { runId, step } = await orphanStep()

    await service.setStepResult(step.stepId, { ok: true })

    const history = await service.getRunHistory(runId)
    assert.equal(
      history.at(-1)?.status,
      'succeeded',
      'the step row says succeeded but no history row does'
    )
    assert.deepEqual(history.at(-1)?.result, { ok: true })
  })

  test('the step is repaired, so the next transition lands in place', async () => {
    const { runId, step } = await orphanStep()

    await service.setStepRunning(step.stepId)
    await service.setStepResult(step.stepId, { ok: true })

    const history = await service.getRunHistory(runId)
    assert.equal(
      history.length,
      1,
      'each transition appended a row instead of updating the one already there'
    )
    assert.equal(history[0]!.status, 'succeeded')
  })
})

/**
 * Dispatch is at-least-once — the relay re-dispatches a step it believes was
 * dropped, and a queue can redeliver a job it already handed out — so the claim
 * is the only thing standing between a duplicate dispatch and a second
 * execution of a side-effecting step.
 */
describe('KyselyWorkflowService — claiming a step for execution', () => {
  const claim = (runId: string, stepName: string, rpcName = 'rpc.fn') =>
    (service as any).claimStepForExecution(
      runId,
      stepName,
      rpcName,
      60_000
    ) as Promise<StepState | null>

  /** Claim on a lease already over, as a worker that died mid-step leaves it. */
  const claimAndLose = (runId: string, stepName: string) =>
    (service as any).claimStepForExecution(runId, stepName, 'rpc.fn', -1_000)

  const watchLogs = () => ({
    rerun: mock.method(service, 'logStepRerun', async () => {}),
    exhausted: mock.method(service, 'logStepAttemptsExhausted', async () => {}),
  })

  test('taking a step back from a dead worker reports the rerun once', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 's1', 'rpc.fn', {})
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
    await service.insertStepState(runId, 's1', 'rpc.fn', {}, { retries: 0 })
    await claimAndLose(runId, 's1')
    mock.method(service, 'resumeWorkflow', async () => {})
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
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', {})
    await service.setStepRunning(step.stepId)
    await service.setStepError(step.stepId, new Error('boom'))
    const logs = watchLogs()

    assert.ok(await claim(runId, 's1'))

    assert.equal(logs.rerun.mock.callCount(), 0)
    assert.equal(logs.exhausted.mock.callCount(), 0)
  })

  test('two dispatches racing for the same pending step: exactly one wins', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    const winners = claims.filter((c) => c !== null)

    assert.equal(
      winners.length,
      1,
      `both dispatches claimed the step, so a side-effecting step would run twice: ${JSON.stringify(claims)}`
    )
    assert.equal((await service.getStepState(runId, 's1')).status, 'running')
  })

  test('two dispatches racing to retry the same failed step: exactly one wins', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepRunning(step.stepId)
    await service.setStepError(step.stepId, new Error('boom'))

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    const winners = claims.filter((c) => c !== null)

    assert.equal(
      winners.length,
      1,
      `both dispatches started a retry, so the failed step would be retried twice concurrently: ${JSON.stringify(claims)}`
    )
    assert.equal(
      (await service.getStepState(runId, 's1')).attemptCount,
      2,
      'the retry raced itself and burned more than one attempt'
    )
  })

  test('a step already claimed is not claimable again', async () => {
    const runId = await seedRun()
    await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    assert.notEqual(await claim(runId, 's1'), null)
    assert.equal(
      await claim(runId, 's1'),
      null,
      'a redelivered job re-claimed a step that is already running'
    )
  })

  test('a succeeded step is not claimable', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepRunning(step.stepId)
    await service.setStepResult(step.stepId, { ok: true })

    assert.equal(await claim(runId, 's1'), null)
  })

  test('a claim that fails releases the step, so it is retryable', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    const first = await claim(runId, 's1')
    assert.notEqual(first, null)
    await service.setStepError(step.stepId, new Error('boom'))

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
    await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })

    await assert.rejects(() => claim(runId, 's1', 'rpc.other'))
    assert.equal(
      (await service.getStepState(runId, 's1')).status,
      'pending',
      'the mismatched claim moved the step anyway'
    )
  })

  test('a step a worker already took is not put back to scheduled', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await claim(runId, 's1')
    await service.setStepScheduled(step.stepId)
    assert.equal((await service.getStepState(runId, 's1')).status, 'running')

    await service.setStepResult(step.stepId, { ok: true })
    await service.setStepScheduled(step.stepId)
    assert.equal((await service.getStepState(runId, 's1')).status, 'succeeded')
  })

  test('a scheduled step is claimable, and only once', async () => {
    const runId = await seedRun()
    const step = await service.insertStepState(runId, 's1', 'rpc.fn', { x: 1 })
    await service.setStepScheduled(step.stepId)

    const claims = await Promise.all([claim(runId, 's1'), claim(runId, 's1')])
    assert.equal(claims.filter((c) => c !== null).length, 1)
  })
})

describe('a run created under a caller-chosen id', () => {
  test('is stored under that id', async () => {
    const id = await service.createRun(
      'wf',
      {},
      false,
      'hash1',
      { type: 'test' },
      {
        runId: 'chosen-id',
      }
    )
    assert.equal(id, 'chosen-id')
    assert.equal((await service.getRun('chosen-id'))?.workflow, 'wf')
  })

  test('a second create under the same id is refused, not a second row', async () => {
    await service.createRun(
      'wf',
      {},
      false,
      'hash1',
      { type: 'test' },
      {
        runId: 'chosen-id',
      }
    )
    await assert.rejects(
      service.createRun(
        'wf',
        {},
        false,
        'hash1',
        { type: 'test' },
        {
          runId: 'chosen-id',
        }
      )
    )
    const rows = await db.selectFrom('workflowRuns').selectAll().execute()
    assert.equal(rows.length, 1)
  })
})
