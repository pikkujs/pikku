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
})
