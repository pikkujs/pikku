import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect, sql } from 'kysely'
import Database from 'better-sqlite3'

import { pikkuState, resetPikkuState } from '@pikku/core/state'
import type { WorkflowServiceOptions } from '@pikku/core/workflow'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { SerializePlugin } from '../src/serialize-plugin.js'
import { KyselyWorkflowService } from '../src/kysely-workflow-service.js'
import { KyselyLeaseService } from '../src/kysely-lease-service.js'
import {
  applyPikkuSchemas,
  leaseSchema,
  workflowSchema,
} from '../src/schema/index.js'

let db: Kysely<KyselyPikkuDB>
let leases: KyselyLeaseService
let service: KyselyWorkflowService
let queued: { delay?: number }[]

const leaseRows = async () =>
  (await sql<{ key: string }>`SELECT key FROM pikku_lease`.execute(db)).rows

beforeEach(async () => {
  resetPikkuState()
  queued = []
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, debug() {}, warn() {} },
    queueService: {
      add: async (_queue: string, _data: unknown, options?: any) => {
        queued.push({ delay: options?.delay })
        return 'job'
      },
    },
  } as any)
  const body = async () => 'done'
  pikkuState(null, 'workflows', 'meta', {
    flow: {
      name: 'flow',
      pikkuFuncId: 'flow',
      source: 'dsl',
      graphHash: 'hash',
      entryNodeIds: ['end'],
      nodes: { end: { nodeId: 'end', flow: 'return', outputExpr: 'done' } },
    },
  } as any)
  pikkuState(null, 'workflows', 'registrations').set('flow', {
    name: 'flow',
    func: body,
  } as any)
  pikkuState(null, 'function', 'meta', {
    flow: {
      pikkuFuncId: 'flow',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    },
  } as any)
  pikkuState(null, 'function', 'functions').set('flow', { func: body } as any)

  db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
  await applyPikkuSchemas(db, [workflowSchema, leaseSchema])
  leases = new KyselyLeaseService(db)
  await leases.init()
  service = new KyselyWorkflowService(db, {
    wireQueues: false,
    leaseService: leases,
  } as WorkflowServiceOptions)
  await service.init()
})

afterEach(async () => {
  await db.destroy()
})

const newRun = () =>
  service.createRun('flow', {}, false, 'hash', { type: 'test' } as any)

describe('KyselyWorkflowService wake-ups on sqlite', () => {
  test('concurrent wake-ups for a held run fold into one pending retry', async () => {
    const runId = await newRun()
    const holder = await leases.acquire(
      `workflow-run:${runId}`,
      'other',
      60_000
    )

    await Promise.all(
      Array.from({ length: 40 }, () =>
        service.orchestrateWorkflow(runId, {} as any)
      )
    )
    assert.equal(queued.length, 1)

    await leases.release(holder!)
    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal((await service.getRun(runId))?.status, 'completed')
    assert.equal(queued.length, 1, 'a won pass left a retry behind')
  })

  test('a finished run leaves no pikku_lease row, even after a duplicate wake-up', async () => {
    const runId = await newRun()

    await service.orchestrateWorkflow(runId, {} as any)
    await service.orchestrateWorkflow(runId, {} as any)

    assert.equal((await service.getRun(runId))?.status, 'completed')
    assert.deepEqual(await leaseRows(), [])
  })

  test('forget only deletes a lease its own holder released', async () => {
    const a = await leases.acquire('k', 'a', 60_000)
    await leases.forget(a!)
    assert.equal((await leaseRows()).length, 1, 'a live lease was deleted')

    await leases.release(a!)
    const b = await leases.acquire('k', 'b', 60_000)
    await leases.forget(a!)
    assert.equal((await leases.get('k'))?.holder, 'b', 'stale forget hit b')

    await leases.release(b!)
    await leases.forget(b!)
    assert.deepEqual(await leaseRows(), [])
  })

  test('listReleased and forgetReleased only see unheld rows under the prefix', async () => {
    const a = await leases.acquire('workflow-run:a', 'x', 60_000)
    const b = await leases.acquire('workflow-run:b', 'x', 60_000)
    const c = await leases.acquire('workflow-run:c', 'x', 60_000)
    const step = await leases.acquire('workflow-step:a:s', 'x', 60_000)
    const beyond = await leases.acquire('workflow-run;z', 'x', 60_000)
    await leases.release(beyond!)
    await leases.release(b!)
    await leases.release(c!)
    await leases.release(step!)

    assert.deepEqual(
      await leases.listReleased('workflow-run:', undefined, 10),
      ['workflow-run:b', 'workflow-run:c']
    )
    assert.deepEqual(
      await leases.listReleased('workflow-run:', 'workflow-run:b', 10),
      ['workflow-run:c']
    )
    assert.deepEqual(await leases.listReleased('workflow-run:', undefined, 1), [
      'workflow-run:b',
    ])

    await leases.forgetReleased(['workflow-run:a', 'workflow-run:b'])
    assert.deepEqual(
      (await leaseRows()).map((row) => row.key).sort(),
      [
        'workflow-run:a',
        'workflow-run:c',
        'workflow-run;z',
        'workflow-step:a:s',
      ],
      'a held row was deleted, or one outside the keys'
    )
    assert.equal((await leases.get(a!.key))?.holder, 'x')
  })

  test('a recovery pass sweeps released rows of finished and missing runs, not live ones', async () => {
    const done = await newRun()
    await service.updateRunStatus(done, 'completed', 'ok')
    const running = await newRun()
    for (const id of [done, running, 'no-such-run']) {
      const lease = await leases.acquire(`workflow-run:${id}`, 'p', 60_000)
      await leases.release(lease!)
    }
    // updateRunStatus ran before the row existed, so only the sweep can clear it.
    await service.recoverWorkflows({ startup: false })

    const keys = (await leaseRows()).map((row) => row.key)
    assert.ok(keys.includes(`workflow-run:${running}`))
    assert.ok(!keys.includes(`workflow-run:${done}`))
    assert.ok(!keys.includes('workflow-run:no-such-run'))
  })

  test('cancelling a run deletes its released lease row', async () => {
    const runId = await newRun()
    const lease = await leases.acquire(`workflow-run:${runId}`, 'p', 60_000)
    await leases.release(lease!)

    await service.updateRunStatus(runId, 'failed', undefined, {
      message: 'cancelled',
    } as any)

    assert.deepEqual(await leaseRows(), [])
  })
})
