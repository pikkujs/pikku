import {
  CamelCasePlugin,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteDialect,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
} from 'kysely'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import type { LeaseService } from '@pikku/core/services'
import { defineServiceTests } from '@pikku/test'
import { SerializePlugin } from '../src/serialize-plugin.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyLeaseService } from '../src/kysely-lease-service.js'
import { applyPikkuSchemas, leaseSchema } from '../src/schema/index.js'

const pgliteDriver = (pg: PGlite): Driver => {
  const connection: DatabaseConnection = {
    executeQuery: async <R>(query: CompiledQuery) => {
      const result = await pg.query<R>(query.sql, [...query.parameters])
      return {
        rows: result.rows,
        numAffectedRows:
          result.affectedRows !== undefined
            ? BigInt(result.affectedRows)
            : undefined,
      }
    },
    streamQuery: async function* () {},
  }
  return {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: async () => void (await pg.exec('BEGIN')),
    commitTransaction: async () => void (await pg.exec('COMMIT')),
    rollbackTransaction: async () => void (await pg.exec('ROLLBACK')),
    releaseConnection: async () => {},
    destroy: async () => {},
  }
}

/** Runs a lease-row sweep right after `acquire` creates a key's lapsed row. */
class SweptLeaseService extends KyselyLeaseService {
  sweeps = 0

  protected override async insertIfAbsent(key: string, holder: string) {
    await super.insertIfAbsent(key, holder)
    if (this.sweeps-- > 0) await this.forgetReleased([key])
  }
}

const kyselyLeases = async (
  db: Kysely<KyselyPikkuDB>,
  Service: typeof KyselyLeaseService = KyselyLeaseService
) => {
  await applyPikkuSchemas(db, [leaseSchema])
  const service = new Service(db)
  await service.init()
  return service
}

const sqliteDb = () =>
  new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })

const pgliteDb = () => {
  const pg = new PGlite()
  return new Kysely<KyselyPikkuDB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => pgliteDriver(pg),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
}

const backends: Record<string, () => Kysely<KyselyPikkuDB>> = {
  sqlite: sqliteDb,
  postgres: pgliteDb,
}

for (const [name, db] of Object.entries(backends)) {
  defineServiceTests({
    name,
    services: { leaseService: (): Promise<LeaseService> => kyselyLeases(db()) },
  })

  describe(`KyselyLeaseService [${name}]: a sweep between insert and take`, () => {
    test('a key whose new row a sweep deleted is still acquired', async () => {
      const leases = (await kyselyLeases(
        db(),
        SweptLeaseService
      )) as SweptLeaseService
      leases.sweeps = 1

      const lease = await leases.acquire('workflow-run:r1', 'h1', 60_000)

      assert.equal(lease?.holder, 'h1')
      assert.equal((await leases.get('workflow-run:r1'))?.holder, 'h1')
    })

    test('a key held elsewhere is still refused', async () => {
      const leases = await kyselyLeases(db())
      await leases.acquire('workflow-run:r1', 'h1', 60_000)

      assert.equal(await leases.acquire('workflow-run:r1', 'h2', 60_000), null)
    })
  })
}
