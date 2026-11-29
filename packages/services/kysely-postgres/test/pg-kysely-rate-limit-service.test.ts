import { afterEach, after } from 'node:test'
import {
  CamelCasePlugin,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
} from 'kysely'
import { PGlite } from '@electric-sql/pglite'
import { defineServiceTests } from '@pikku/core/testing'
import {
  applyPikkuSchemas,
  rateLimitSchema,
  type KyselyPikkuDB,
} from '@pikku/kysely'
import { PgKyselyRateLimitService } from '../src/pg-kysely-rate-limit-service.js'

/** An in-process Postgres, so the window arithmetic runs on a real Postgres clock. */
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
    destroy: () => pg.close(),
  }
}

const kyselyOn = (pg: PGlite) =>
  new Kysely<KyselyPikkuDB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => pgliteDriver(pg),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin()],
  })

let prepared: Promise<PGlite> | undefined
const open: Kysely<KyselyPikkuDB>[] = []

const prepareDb = async () => {
  const pg = new PGlite()
  await applyPikkuSchemas(kyselyOn(pg), [rateLimitSchema])
  return pg
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.destroy()))
})

after(async () => {
  await (await prepared)?.close()
})

defineServiceTests({
  name: 'postgres clock',
  services: {
    rateLimitService: async () => {
      prepared ??= prepareDb()
      const db = kyselyOn((await (await prepared).clone()) as PGlite)
      open.push(db)
      const service = new PgKyselyRateLimitService(db)
      await service.init()
      return service
    },
  },
})
