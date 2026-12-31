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
import { SerializePlugin } from '../src/serialize-plugin.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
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
  // PGlite has one connection, so callers take turns to keep transactions apart.
  let tail = Promise.resolve()
  let release = () => {}
  return {
    init: async () => {},
    acquireConnection: async () => {
      const turn = tail
      let done = () => {}
      tail = new Promise<void>((resolve) => (done = resolve))
      await turn
      release = done
      return connection
    },
    beginTransaction: async () => void (await pg.exec('BEGIN')),
    commitTransaction: async () => void (await pg.exec('COMMIT')),
    rollbackTransaction: async () => void (await pg.exec('ROLLBACK')),
    releaseConnection: async () => release(),
    destroy: async () => pg.close(),
  }
}

export const pgliteDb = () => {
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
