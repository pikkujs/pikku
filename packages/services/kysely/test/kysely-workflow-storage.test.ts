import { describe, test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect, sql } from 'kysely'
import Database from 'better-sqlite3'

import type { WorkflowServiceOptions } from '@pikku/core/workflow'
import { InMemoryLeaseService } from '@pikku/core/services'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { SerializePlugin } from '../src/serialize-plugin.js'
import { KyselyWorkflowService } from '../src/kysely-workflow-service.js'
import { KyselyWorkflowRunService } from '../src/kysely-workflow-run-service.js'
import {
  WorkflowStorageCounters,
  deleteRuns,
} from '../src/kysely-workflow-storage.js'
import {
  applyPikkuSchemas,
  workflowSchema,
  workflowStorageSchema,
} from '../src/schema/index.js'

let db: Kysely<KyselyPikkuDB>
let service: KyselyWorkflowService
let runs: KyselyWorkflowRunService
let statements: string[]

const wire = { type: 'test' } as any

beforeEach(async () => {
  statements = []
  db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
    log: (event) => {
      if (event.level === 'query') statements.push(event.query.sql)
    },
  })
  await applyPikkuSchemas(db, [workflowSchema])
  service = new KyselyWorkflowService(db, {
    wireQueues: false,
    leaseService: new InMemoryLeaseService(),
  } as WorkflowServiceOptions)
  await service.init()
  runs = new KyselyWorkflowRunService(db)
})

afterEach(async () => {
  mock.timers.reset()
  await db.destroy()
})

const finish = async (workflow: string, runId?: string) => {
  const id = await service.createRun(workflow, { a: 1 }, false, 'h', wire, {
    runId,
  })
  await service.updateRunStatus(id, 'completed', { ok: true })
  return id
}

describe('an explicit empty status list', () => {
  test('selects no runs and counts none', async () => {
    await finish('wf')
    const page = await runs.listRunPage({ workflowName: 'wf', statuses: [] })
    assert.deepEqual(page.rows, [])
    assert.equal(page.nextCursor, null)
    assert.equal(page.totalCount, 0)
    const all = await runs.listRunPage({ workflowName: 'wf' })
    assert.equal(all.rows.length, 1)
  })
})

describe('the storage counter table appearing after boot', () => {
  test('a recount sees it at once', async () => {
    await finish('wf')
    await assert.rejects(runs.recountStorage(), /workflow-storage/)
    await applyPikkuSchemas(db, [workflowStorageSchema])
    assert.deepEqual(await runs.recountStorage(), { workflows: 1 })
    // The write path of the service is the same connection's, so it counts now.
    await service.createRun('wf', { a: 1 }, false, 'h', wire)
    const row = await db
      .selectFrom('workflowStorage')
      .select('bytesWritten')
      .where('workflow', '=', 'wf')
      .where('day', '!=', '0000-00-00')
      .executeTakeFirst()
    assert.ok(
      Number(row?.bytesWritten) > 0,
      'the service still thinks no table'
    )
  })

  test('the write path rechecks after an interval, not on every write', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() })
    const counters = new WorkflowStorageCounters(db)
    assert.equal(await counters.enabled(), false)
    await applyPikkuSchemas(db, [workflowStorageSchema])
    assert.equal(await counters.enabled(), false, 'rechecked too soon')
    mock.timers.tick(31_000)
    assert.equal(await counters.enabled(), true)
  })
})

describe('deleting runs when the counter write is refused', () => {
  test('the delete still lands, and the counters keep what they had', async () => {
    await applyPikkuSchemas(db, [workflowStorageSchema])
    const id = await finish('wf')
    await sql`create trigger refuse_counter before insert on workflow_storage begin select raise(abort, 'refused'); end`.execute(
      db
    )
    const counters = new WorkflowStorageCounters(db)
    const warn = mock.method(console, 'warn', () => {})
    try {
      assert.equal(await deleteRuns(db, counters, { workflowRunId: id }), 1)
      assert.equal(warn.mock.callCount(), 1)
    } finally {
      warn.mock.restore()
    }
    assert.equal(await runs.getRun(id), null)
  })

  test('a refused savepoint skips the counter update, not the delete', async () => {
    await applyPikkuSchemas(db, [workflowStorageSchema])
    const id = await finish('wf')
    const refusing = db.withPlugin({
      transformQuery: (args) => {
        const node = args.node as any
        if (
          node.kind === 'RawNode' &&
          node.sqlFragments.join('').startsWith('savepoint ')
        ) {
          throw new Error('savepoints refused')
        }
        return args.node
      },
      transformResult: async (args) => args.result,
    })
    const counters = new WorkflowStorageCounters(db)
    const before = await counters.enabled()
    assert.equal(before, true)
    const warn = mock.method(console, 'warn', () => {})
    try {
      assert.equal(
        await deleteRuns(refusing, counters, { workflowRunId: id }),
        1
      )
      assert.equal(warn.mock.callCount(), 1)
    } finally {
      warn.mock.restore()
    }
    assert.equal(await runs.getRun(id), null)
  })

  test('cleans up exactly the runs it locked, a chunk at a time', async () => {
    await applyPikkuSchemas(db, [workflowStorageSchema])
    for (let i = 0; i < 5; i++) await finish('bulk', `r-${i}`)
    const keep = await service.createRun('bulk', {}, false, 'h', wire)
    statements.length = 0
    const deleted = await deleteRuns(
      db,
      new WorkflowStorageCounters(db),
      { workflow: 'bulk', statuses: ['completed'] },
      { chunkSize: 2 }
    )
    assert.equal(deleted, 5)
    assert.equal(
      statements.filter((s) => s.startsWith('delete from "workflow_runs"'))
        .length,
      3,
      'five runs in chunks of two'
    )
    assert.ok(await runs.getRun(keep), 'a running run is not cleared')
    const [bucket] = await db
      .selectFrom('workflowStorage')
      .select(['runs'])
      .where('workflow', '=', 'bulk')
      .execute()
    assert.equal(Number(bucket?.runs), 1, 'the counters keep only the live run')
  })
})

describe('run ids that look like JSON or a boolean', () => {
  test('cleanup deletes only the eligible one of two near-identical ids', async () => {
    await finish('ids', '{"x": 1}')
    await service.createRun('ids', {}, false, 'h', wire, {
      runId: '{"x":1}',
    })
    const deleted = await runs.clearRuns({
      workflowName: 'ids',
      olderThan: new Date(Date.now() + 60_000),
    })
    assert.equal(deleted, 1)
    assert.equal(await runs.getRun('{"x": 1}'), null)
    assert.ok(await runs.getRun('{"x":1}'), 'the running run is untouched')
  })

  test('a page through them keeps string ids and skips nothing', async () => {
    const ids = ['{"x":1}', '{"x":2}', '{"x":3}', 'true']
    for (const id of ids) await finish('paged', id)
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = await runs.listRunPage({
        workflowName: 'paged',
        limit: 1,
        sort: { column: 'createdAt', direction: 'desc' },
        cursor,
      } as any)
      for (const row of page.rows) {
        assert.equal(typeof row.id, 'string')
        seen.push(row.id)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    assert.deepEqual([...seen].sort(), [...ids].sort())
  })
})

describe('listing by an explicit empty run id', () => {
  test('filters to that id, not to every run', async () => {
    await finish('wf')
    const page = await runs.listRunPage({ workflowName: 'wf', runId: '' })
    assert.deepEqual(page.rows, [])
    assert.equal(page.totalCount, 0)
  })
})

describe('a cancelled run within its grace period', () => {
  test('is left alone until the grace has passed', async () => {
    const id = await service.createRun('grace', {}, false, 'h', wire)
    await service.updateRunStatus(id, 'cancelled')
    const options = {
      workflowName: 'grace',
      olderThan: new Date(Date.now() + 60_000),
    }
    assert.equal(await runs.clearRuns(options), 0)
    assert.ok(await runs.getRun(id))

    await db
      .updateTable('workflowRuns')
      .set({ updatedAt: new Date(Date.now() - 10 * 60_000) })
      .where('workflowRunId', '=', id)
      .execute()
    assert.equal(await runs.clearRuns(options), 1)
  })
})

describe('a running run whose id looks like JSON', () => {
  test('keeps its string id in the summary, getRun and listRuns', async () => {
    const id = '{"x":1}'
    await service.createRun('jsonid', {}, false, 'h', wire, { runId: id })
    const [summary] = await runs.getWorkflowSummary({
      since: new Date(Date.now() - 60_000),
    })
    assert.equal(summary?.runningNow, 1)
    assert.equal((await runs.getRun(id))?.id, id)
    assert.deepEqual(
      (await runs.listRuns({ workflowName: 'jsonid' })).map((run) => run.id),
      [id]
    )
  })
})
