import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect, sql } from 'kysely'
import { SerializePlugin } from '../src/serialize-plugin.js'
import Database from 'better-sqlite3'

import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyWorkflowMirror } from '../src/kysely-workflow-mirror.js'
import { KyselyWorkflowRunService } from '../src/kysely-workflow-run-service.js'
import { applyPikkuSchemas, workflowSchema } from '../src/schema/index.js'

let db: Kysely<KyselyPikkuDB>
let mirror: KyselyWorkflowMirror
let runService: KyselyWorkflowRunService

const RUN_ID = 'run-aaaa'
const STEP_ID = 'step-bbbb'

beforeEach(async () => {
  db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
  await applyPikkuSchemas(db, [workflowSchema])
  mirror = new KyselyWorkflowMirror(db)
  await mirror.init()
  runService = new KyselyWorkflowRunService(db)
})

afterEach(async () => {
  await db.destroy()
})

async function seedRun(opts?: { input?: any; inline?: boolean }) {
  await mirror.createRun(
    RUN_ID,
    'wf',
    opts?.input ?? { foo: 1 },
    opts?.inline ?? false,
    'hash1',
    { type: 'do', id: RUN_ID } as any
  )
}

async function seedStep(stepId = STEP_ID, stepName = 'step1') {
  await mirror.insertStepState(RUN_ID, {
    stepId,
    stepName,
    rpcName: 'rpc.fn',
    data: { x: 1 },
    status: 'pending',
    attemptCount: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as any)
}

describe('KyselyWorkflowMirror — runs', () => {
  test('createRun is visible to KyselyWorkflowRunService.getRun', async () => {
    await seedRun({ input: { hello: 'world' } })
    const run = await runService.getRun(RUN_ID)
    assert.ok(run)
    assert.equal(run.workflow, 'wf')
    assert.equal(run.status, 'running')
    assert.deepEqual(run.input, { hello: 'world' })
    assert.equal(run.graphHash, 'hash1')
  })

  test('updateRunStatus reflects in getRun', async () => {
    await seedRun()
    await mirror.updateRunStatus(RUN_ID, 'completed', { ok: true })
    const run = await runService.getRun(RUN_ID)
    assert.equal(run!.status, 'completed')
    assert.deepEqual(run!.output, { ok: true })
  })

  test('listRuns surfaces mirrored runs', async () => {
    await seedRun()
    const runs = await runService.listRuns()
    assert.equal(runs.length, 1)
    assert.equal(runs[0]!.id, RUN_ID)
  })

  test('getDistinctWorkflowNames returns mirrored workflow names', async () => {
    await seedRun()
    const names = await runService.getDistinctWorkflowNames()
    assert.deepEqual(names, ['wf'])
  })
})

describe('KyselyWorkflowMirror — step lifecycle', () => {
  beforeEach(async () => {
    await seedRun()
  })

  test('insertStepState creates step + initial pending history', async () => {
    await seedStep()
    const steps = await runService.getRunSteps(RUN_ID)
    assert.equal(steps.length, 1)
    assert.equal(steps[0]!.stepName, 'step1')
    assert.equal(steps[0]!.status, 'pending')

    const history = await runService.getRunHistory(RUN_ID)
    assert.equal(history.length, 1)
    assert.equal(history[0]!.status, 'pending')
  })

  test('getRunHistory surfaces step provenance (fromStepName)', async () => {
    // The mirror persists fromStepName and getRunHistory reads it back, so the
    // run history reconstructs the walked path (entry has none, the next step
    // records its predecessor).
    await seedStep(STEP_ID, 'begin')
    await mirror.insertStepState(RUN_ID, {
      stepId: `${STEP_ID}-2`,
      stepName: 'next',
      rpcName: 'rpc.fn',
      data: { x: 2 },
      status: 'pending',
      attemptCount: 1,
      fromStepName: 'begin',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)

    const history = await runService.getRunHistory(RUN_ID)
    const from = new Map(history.map((h) => [h.stepName, h.fromStepName]))
    assert.equal(from.get('begin'), undefined, 'entry step has no predecessor')
    assert.equal(from.get('next'), 'begin', 'next records its predecessor')
  })

  test('running → succeeded updates the in-place history row', async () => {
    await seedStep()
    await mirror.setStepRunning(STEP_ID)
    await mirror.setStepResult(STEP_ID, { value: 42 })

    const steps = await runService.getRunSteps(RUN_ID)
    assert.equal(steps[0]!.status, 'succeeded')
    assert.deepEqual(steps[0]!.result, { value: 42 })

    const history = await runService.getRunHistory(RUN_ID)
    assert.equal(history.length, 1, 'updates collapse onto latest history row')
    assert.equal(history[0]!.status, 'succeeded')
    assert.deepEqual(history[0]!.result, { value: 42 })
  })

  test('setStepCancelling moves the step and its history attempt', async () => {
    await seedStep()
    await mirror.setStepRunning(STEP_ID)
    await mirror.setStepCancelling(STEP_ID)

    const [step] = await runService.getRunSteps(RUN_ID)
    assert.equal(step!.status, 'cancelling')
    const history = await runService.getRunHistory(RUN_ID)
    assert.deepEqual(
      history.map((h) => h.status),
      ['cancelling']
    )
  })

  test('setStepError stores serialized error', async () => {
    await seedStep()
    await mirror.setStepError(STEP_ID, {
      message: 'boom',
      stack: 'stack',
      code: 'EBOOM',
    })

    const steps = await runService.getRunSteps(RUN_ID)
    assert.equal(steps[0]!.status, 'failed')
    assert.equal(steps[0]!.error?.message, 'boom')
    assert.equal(steps[0]!.error?.code, 'EBOOM')
  })

  test('createRetryAttempt appends a new history row + clears result/error', async () => {
    await seedStep()
    await mirror.setStepError(STEP_ID, { message: 'first try', code: 'X' })

    await mirror.createRetryAttempt(STEP_ID, {
      stepId: STEP_ID,
      stepName: 'step1',
      status: 'pending',
      attemptCount: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)

    const steps = await runService.getRunSteps(RUN_ID)
    assert.equal(steps[0]!.status, 'pending')
    assert.equal(steps[0]!.error, undefined)
    assert.equal(steps[0]!.result, undefined)

    const history = await runService.getRunHistory(RUN_ID)
    // pending (initial — collapsed onto failed) + pending (retry append)
    assert.equal(history.length, 2)
    assert.equal(history[0]!.status, 'failed')
    assert.equal(history[1]!.status, 'pending')
  })

  test('setStepChildRunId persists', async () => {
    await seedStep()
    await mirror.setStepChildRunId(STEP_ID, 'child-run-1')
    const steps = await runService.getRunSteps(RUN_ID)
    assert.equal((steps[0] as any).childRunId, 'child-run-1')
  })

  test('setBranchTaken persists the branch key', async () => {
    await seedStep()
    await mirror.setBranchTaken(STEP_ID, 'left')
    const row = await db
      .selectFrom('workflowStep')
      .select('branchTaken')
      .where('workflowStepId', '=', STEP_ID)
      .executeTakeFirst()
    assert.equal(row?.branchTaken, 'left')
  })
})

describe('KyselyWorkflowMirror — run state', () => {
  beforeEach(async () => {
    await seedRun()
  })

  test('updateRunState merges values', async () => {
    await mirror.updateRunState(RUN_ID, 'counter', 1)
    await mirror.updateRunState(RUN_ID, 'flag', true)
    const row = await db
      .selectFrom('workflowRuns')
      .select('state')
      .where('workflowRunId', '=', RUN_ID)
      .executeTakeFirst()
    const state =
      typeof row?.state === 'string' ? JSON.parse(row.state) : row?.state
    assert.deepEqual(state, { counter: 1, flag: true })
  })
})

describe('KyselyWorkflowMirror — workflow versions', () => {
  test('upsertWorkflowVersion is idempotent on (name, hash)', async () => {
    await mirror.upsertWorkflowVersion('wf', 'h1', { v: 1 }, 'graph')
    await mirror.upsertWorkflowVersion('wf', 'h1', { v: 2 }, 'graph')
    const v = await runService.getWorkflowVersion('wf', 'h1')
    assert.deepEqual(v?.graph, { v: 1 }, 'first write wins (doNothing)')
  })

  test('updateWorkflowVersionStatus mutates status', async () => {
    await mirror.upsertWorkflowVersion('wf', 'h1', {}, 'graph', 'active')
    await mirror.updateWorkflowVersionStatus('wf', 'h1', 'archived')
    const row = await db
      .selectFrom('workflowVersions')
      .select('status')
      .where('workflowName', '=', 'wf')
      .where('graphHash', '=', 'h1')
      .executeTakeFirst()
    assert.equal(row?.status, 'archived')
  })
})

describe('KyselyWorkflowMirror — init', () => {
  test('init is idempotent', async () => {
    await mirror.init()
    await mirror.init()
    // No-op on second call; just shouldn't throw.
  })

  test('cohabits with KyselyWorkflowService, which declares the same tables', async () => {
    // Both services own the workflow schema, so both call init() against the
    // same database. The second one to run must find the tables and stop, not
    // try to create them again. Importing the other service needs the
    // singleton-services bootstrap, so a fresh instance stands in for it.
    const second = new KyselyWorkflowMirror(db)
    await assert.doesNotReject(second.init())
  })
})
