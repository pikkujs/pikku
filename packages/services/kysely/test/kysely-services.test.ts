import { describe, test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect } from 'kysely'
import { SerializePlugin } from '../src/serialize-plugin.js'
import Database from 'better-sqlite3'
import { PostgresJSDialect } from 'kysely-postgres-js'
import postgres from 'postgres'
import { defineServiceTests } from '@pikku/test'

import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyChannelStore } from '../src/kysely-channel-store.js'
import { KyselyEventHubStore } from '../src/kysely-eventhub-store.js'
import { KyselyWorkflowService } from '../src/kysely-workflow-service.js'
import { InMemoryLeaseService } from '@pikku/core/services'
import { KyselyWorkflowRunService } from '../src/kysely-workflow-run-service.js'
import { KyselyDeploymentService } from '../src/kysely-deployment-service.js'
import { KyselyAgentStorageService } from '../src/kysely-agent-storage-service.js'
import { KyselyAgentRunService } from '../src/kysely-agent-run-service.js'
import { KyselyAgentRunStateService } from '../src/kysely-agent-run-state-service.js'
import { KyselySecretService } from '../src/kysely-secret-service.js'
import { KyselyCredentialService } from '../src/kysely-credential-service.js'
import { KyselySessionStore } from '../src/kysely-session-store.js'
import {
  agentSchema,
  applyPikkuSchemas,
  channelSchema,
  credentialSchema,
  deploymentSchema,
  secretSchema,
  sessionSchema,
  workflowSchema,
  workflowStorageSchema,
} from '../src/schema/index.js'

/**
 * Every schema the services under test boot against. They no longer create
 * their own tables, so the harness stands in for `pikku db migrate`.
 */
const SERVICE_SCHEMAS = [
  channelSchema,
  workflowSchema,
  workflowStorageSchema,
  deploymentSchema,
  agentSchema,
  secretSchema,
  credentialSchema,
  sessionSchema,
]

function createSqliteDb(): Kysely<KyselyPikkuDB> {
  return new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({
      database: new Database(':memory:'),
    }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
}

function createPostgresDb(): Kysely<KyselyPikkuDB> | null {
  const url = process.env.DATABASE_URL
  if (!url) return null

  return new Kysely<KyselyPikkuDB>({
    dialect: new PostgresJSDialect({ postgres: postgres(url) }),
    plugins: [new CamelCasePlugin()],
  })
}

async function dropAllTables(db: Kysely<KyselyPikkuDB>): Promise<void> {
  const tables = [
    'pikku_user_sessions',
    'pikku_deployment_functions',
    'pikku_deployments',
    'agent_tool_call',
    'agent_message',
    'agent_run_score',
    'agent_run',
    'agent_working_memory',
    'agent_threads',
    'channel_subscriptions',
    'channels',
    'workflow_step_history',
    'workflow_step',
    'workflow_runs',
    'workflow_versions',
    'workflow_storage',
    'secrets_audit',
    'secret_kek_salts',
    'secrets',
    'credentials_audit',
    'credential_kek_salts',
    'credentials',
  ]
  for (const table of tables) {
    await db.schema.dropTable(table).ifExists().execute()
  }
}

/**
 * `KyselyWorkflowService` is the SQLite flavour: a dialect overrides what its SQL
 * cannot express, `json_set` above all. Postgres runs these same suites against
 * `PgKyselyWorkflowService`, in `@pikku/kysely-postgres`, which this package
 * cannot import.
 */
const sqliteWorkflowServices = (getDb: () => Kysely<KyselyPikkuDB>) => ({
  workflowRunService: async () => new KyselyWorkflowRunService(getDb()),
  workflowSummary: async () => {
    const workflowService = new KyselyWorkflowService(getDb(), {
      leaseService: new InMemoryLeaseService(),
    })
    await workflowService.init()
    return {
      workflowService,
      runService: new KyselyWorkflowRunService(getDb()),
      backdate: async (runId: string, createdAt: Date, updatedAt?: Date) => {
        await getDb()
          .updateTable('workflowRuns')
          .set({ createdAt, ...(updatedAt ? { updatedAt } : {}) })
          .where('workflowRunId', '=', runId)
          .execute()
      },
    }
  },
  workflowService: async () => {
    const s = new KyselyWorkflowService(getDb(), {
      leaseService: new InMemoryLeaseService(),
    })
    await s.init()
    return s
  },
  workflowCompensationQueued: async () => {
    const s = new KyselyWorkflowService(getDb(), {
      wireQueues: false,
      leaseService: new InMemoryLeaseService(),
    })
    await s.init()
    return s
  },
  workflowFencing: async () => {
    const service = new KyselyWorkflowService(getDb(), {
      leaseService: new InMemoryLeaseService(),
    })
    await service.init()
    return {
      service,
      lapseLease: async (runId, stepName) => {
        await getDb()
          .updateTable('workflowStep')
          .set({ leaseExpiresAt: 1 })
          .where('workflowRunId', '=', runId)
          .where('stepName', '=', stepName)
          .execute()
      },
    }
  },
})

function registerTests(
  dialectName: string,
  getDb: () => Kysely<KyselyPikkuDB>,
  workflowServices: Partial<ReturnType<typeof sqliteWorkflowServices>> = {}
) {
  test(`expired channels are swept in bounded batches [${dialectName}]`, async () => {
    const db = getDb()
    const store = new KyselyChannelStore(db)
    await store.init()
    const expired = () =>
      db
        .selectFrom('channels')
        .select('channelId')
        .where('channelName', '=', 'expired')
        .execute()
    const live = (channelId: string) =>
      store.addChannel({
        channelId,
        channelName: 'live',
        resumeKeyHash: channelId,
        resumeUntil: Date.now() + 60_000,
      })
    await db
      .insertInto('channels')
      .values(
        Array.from({ length: 257 }, (_, i) => ({
          channelId: 'stale-' + i,
          channelName: 'expired',
          resumeUntil: i,
        }))
      )
      .execute()
    await live('first')
    assert.deepEqual(await expired(), [{ channelId: 'stale-256' }])
    await live('second')
    assert.deepEqual(await expired(), [])
    assert.equal((await store.getChannel('first')).channelName, 'live')
    await store.removeChannels(['first', 'second'])
  })

  describe(`KyselyAgentRunStateService.resolveApproval [${dialectName}]`, () => {
    const suspend = async (
      store: KyselyAgentRunStateService,
      toolCallId: string,
      expiresAt?: Date
    ) => {
      const storage = new KyselyAgentStorageService(getDb())
      const thread = await storage.createThread('resource')
      const runId = await store.createRun({
        agentName: 'agent',
        threadId: thread.id,
        resourceId: 'resource',
        status: 'suspended',
        usage: { inputTokens: 0, outputTokens: 0, model: 'test' },
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      await store.updateRun(runId, {
        status: 'suspended',
        suspendReason: 'approval',
        pendingApprovals: [
          {
            type: 'tool-call',
            toolCallId,
            toolName: 'refund',
            args: {},
            expiresAt,
          },
        ],
      })
      return runId
    }

    test('claims once, only on the named run, and only inside the expiry', async () => {
      const store = new KyselyAgentRunStateService(getDb())
      await store.init()
      const live = new Date(Date.now() + 60 * 60 * 1000)
      const runA = await suspend(store, 'state-tc-a', live)
      const runB = await suspend(store, 'state-tc-b', live)
      const expired = await suspend(
        store,
        'state-tc-expired',
        new Date(Date.now() - 1000)
      )
      const unstamped = await suspend(store, 'state-tc-unstamped')

      const run = await store.getRun(runA)
      assert.ok(
        run?.pendingApprovals?.[0]?.expiresAt instanceof Date,
        'the expiry reads back as a Date'
      )

      const claim = (runId: string, toolCallId: string) =>
        store.resolveApproval({ runId, toolCallId, status: 'approved' })

      assert.equal(await claim(runA, 'state-tc-b'), false, 'not across runs')
      assert.equal(await claim(runB, 'state-tc-b'), true)
      assert.equal(await claim(runB, 'state-tc-b'), false, 'not twice')
      assert.equal(await claim(expired, 'state-tc-expired'), false)
      assert.equal(await claim(unstamped, 'state-tc-unstamped'), false)
    })
  })

  defineServiceTests({
    name: dialectName,
    services: {
      channelStore: async () => {
        const s = new KyselyChannelStore(getDb())
        await s.init()
        return s
      },
      eventHubStore: async () => {
        const s = new KyselyEventHubStore(getDb())
        await s.init()
        return s
      },
      ...workflowServices,
      deploymentService: async () => {
        const s = new KyselyDeploymentService(
          { heartbeatInterval: 60000, heartbeatTtl: 120000 },
          getDb()
        )
        await s.init()
        return s
      },
      agentStorageService: async () => {
        const s = new KyselyAgentStorageService(getDb())
        await s.init()
        return s
      },
      agentRunService: async () => new KyselyAgentRunService(getDb()),
      secretService: async (config) => {
        const s = new KyselySecretService(getDb(), config)
        await s.init()
        return s
      },
      credentialService: async (config) => {
        const s = new KyselyCredentialService(getDb(), config)
        await s.init()
        return s
      },
      sessionStore: async () => {
        const s = new KyselySessionStore(getDb())
        await s.init()
        return s
      },
    },
  })

  describe(`KyselySecretService audit [${dialectName}]`, () => {
    const kek = 'test-key-encryption-key-32chars!'

    test('audit logs writes, reads, and deletes', async () => {
      const service = new KyselySecretService(getDb(), {
        key: kek,
        audit: true,
        auditReads: true,
      })
      await service.init()
      await service.setSecret('audit-test', 'value')
      await service.getSecret('audit-test')
      await service.deleteSecret('audit-test')

      const logs = await getDb()
        .selectFrom('secretsAudit')
        .select(['secretKey', 'action'])
        .where('secretKey', '=', 'audit-test')
        .orderBy('performedAt', 'asc')
        .execute()

      assert.equal(logs.length, 3)
      assert.equal(logs[0]!.action, 'write')
      assert.equal(logs[1]!.action, 'read')
      assert.equal(logs[2]!.action, 'delete')
    })

    test('audit skips reads when auditReads is false', async () => {
      const service = new KyselySecretService(getDb(), {
        key: kek,
        audit: true,
        auditReads: false,
      })
      await service.init()
      await service.setSecret('no-read-audit', 'value')
      await service.getSecret('no-read-audit')

      const logs = await getDb()
        .selectFrom('secretsAudit')
        .select(['action'])
        .where('secretKey', '=', 'no-read-audit')
        .execute()

      assert.equal(logs.length, 1)
      assert.equal(logs[0]!.action, 'write')
    })
  })

  describe(`KyselySecretService KEK derivation [${dialectName}]`, () => {
    const kek = 'test-key-encryption-key-32chars!'

    beforeEach(async () => {
      await getDb().deleteFrom('secrets').execute()
      await getDb().deleteFrom('secretKekSalts').execute()
    })

    test('a KEK salt row is created once per key version', async () => {
      const service = new KyselySecretService(getDb(), { key: kek })
      await service.init()
      await service.setSecret('salt-a', 'one')
      await service.setSecret('salt-b', 'two')

      const rows = await getDb()
        .selectFrom('secretKekSalts')
        .select(['keyVersion', 'salt'])
        .execute()

      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.keyVersion, 1)
      assert.ok(rows[0]!.salt.length > 0)
    })

    test('a second instance reuses the stored salt rather than minting one', async () => {
      const first = new KyselySecretService(getDb(), { key: kek })
      await first.init()
      await first.setSecret('shared-salt', 'value')

      const second = new KyselySecretService(getDb(), { key: kek })
      await second.init()
      assert.equal((await second.getSecret('shared-salt')).reveal(), 'value')

      const rows = await getDb()
        .selectFrom('secretKekSalts')
        .selectAll()
        .execute()
      assert.equal(rows.length, 1)
    })

    test('getSecrets over 50 secrets costs one KEK derivation, not 50', async () => {
      const service = new KyselySecretService(getDb(), { key: kek })
      await service.init()

      const keys: string[] = []
      for (let i = 0; i < 50; i++) {
        const key = `bulk-${i}`
        keys.push(key)
        await service.setSecret(key, `value-${i}`)
      }

      const reader = new KyselySecretService(getDb(), { key: kek })
      await reader.init()

      const start = performance.now()
      const out = await reader.getSecrets(keys)
      const elapsed = performance.now() - start

      assert.equal(Object.keys(out).length, 50)
      assert.equal(out['bulk-7']!.reveal(), 'value-7')
      assert.ok(
        elapsed < 400,
        `getSecrets over 50 secrets took ${elapsed.toFixed(0)}ms; one derivation per secret would cost seconds`
      )
    })

    test('rotateKEK over 50 secrets derives two KEKs, not 100', async () => {
      const previousKey = 'previous-key-encryption-key-32c!'
      const writer = new KyselySecretService(getDb(), {
        key: previousKey,
        keyVersion: 1,
      })
      await writer.init()

      for (let i = 0; i < 50; i++) {
        await writer.setSecret(`rotate-${i}`, `value-${i}`)
      }

      const rotator = new KyselySecretService(getDb(), {
        key: kek,
        keyVersion: 2,
        previousKey,
      })
      await rotator.init()

      const start = performance.now()
      const rotated = await rotator.rotateKEK()
      const elapsed = performance.now() - start

      assert.equal(rotated, 50)
      assert.equal((await rotator.getSecret('rotate-7')).reveal(), 'value-7')
      assert.ok(
        elapsed < 700,
        `rotating 50 secrets took ${elapsed.toFixed(0)}ms; two derivations per secret would cost seconds`
      )

      const salts = await getDb()
        .selectFrom('secretKekSalts')
        .select('keyVersion')
        .orderBy('keyVersion', 'asc')
        .execute()
      assert.deepEqual(
        salts.map((r) => r.keyVersion),
        [1, 2]
      )
    })

    test('a wrong KEK passphrase fails loudly rather than returning garbage', async () => {
      const writer = new KyselySecretService(getDb(), { key: kek })
      await writer.init()
      await writer.setSecret('wrong-kek', 'value')

      const reader = new KyselySecretService(getDb(), {
        key: 'a-completely-different-kek-32ch!',
      })
      await reader.init()
      await assert.rejects(() => reader.getSecret('wrong-kek'))
    })
  })

  describe(`KyselyCredentialService audit [${dialectName}]`, () => {
    const kek = 'test-key-encryption-key-32chars!'

    test('audit logs writes, reads, and deletes', async () => {
      const service = new KyselyCredentialService(getDb(), {
        key: kek,
        audit: true,
        auditReads: true,
      })
      await service.init()
      await service.set('audit-cred', { token: 'abc' }, 'user-1')
      await service.get('audit-cred', 'user-1')
      await service.delete('audit-cred', 'user-1')

      const logs = await getDb()
        .selectFrom('credentialsAudit')
        .select(['credentialName', 'userId', 'action'])
        .where('credentialName', '=', 'audit-cred')
        .orderBy('performedAt', 'asc')
        .execute()

      assert.equal(logs.length, 3)
      assert.equal(logs[0]!.action, 'write')
      assert.equal(logs[0]!.userId, 'user-1')
      assert.equal(logs[1]!.action, 'read')
      assert.equal(logs[2]!.action, 'delete')
    })

    test('audit logs global credential with null user_id', async () => {
      const service = new KyselyCredentialService(getDb(), {
        key: kek,
        audit: true,
        auditReads: true,
      })
      await service.init()
      await service.set('global-cred', { key: 'val' })
      await service.get('global-cred')

      const logs = await getDb()
        .selectFrom('credentialsAudit')
        .select(['credentialName', 'userId', 'action'])
        .where('credentialName', '=', 'global-cred')
        .execute()

      assert.equal(logs.length, 2)
      assert.equal(logs[0]!.userId, null)
      assert.equal(logs[1]!.userId, null)
    })
  })
}

describe('Kysely Services - SQLite', () => {
  let db: Kysely<KyselyPikkuDB>

  before(async () => {
    db = createSqliteDb()
    await applyPikkuSchemas(db, SERVICE_SCHEMAS)
  })

  after(async () => {
    await db.destroy()
  })

  registerTests(
    'SQLite',
    () => db,
    sqliteWorkflowServices(() => db)
  )
})

describe(
  'Kysely Services - PostgreSQL',
  {
    skip: !process.env.DATABASE_URL ? 'DATABASE_URL not set' : undefined,
  },
  () => {
    let db: Kysely<KyselyPikkuDB>

    before(async () => {
      db = createPostgresDb()!
      await dropAllTables(db)
      await applyPikkuSchemas(db, SERVICE_SCHEMAS)
    })

    after(async () => {
      if (db) {
        await dropAllTables(db)
        await db.destroy()
      }
    })

    registerTests('PostgreSQL', () => db)
  }
)
