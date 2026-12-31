import { createHash } from 'node:crypto'
import {
  MIGRATION_TRACKING_TABLE,
  checkProbeHook,
  postgresProbeExecutor,
} from '@pikku/migrator-sql'
import { PostgresMigrationExecutor } from '@pikku/migrator-sql/postgres'
import {
  SqliteMigrationExecutor,
  type SyncSqliteDatabase,
} from '@pikku/migrator-sql/sqlite'

/** One connection to Postgres: what is read and what is changed happen in its transaction. */
export interface PostgresQueryClient {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
  exec?(sql: string): Promise<unknown>
}

/**
 * The configured database, open in a transaction, as what a declaration is
 * compared with in place of a replay of the migration files.
 *
 * Everything planned is applied here as it is planned, so the later steps see
 * it and the engine, with the real rows, is what says whether it can be done.
 * Nothing is kept unless the whole run is: see {@link withLiveDatabase}.
 */
export type LiveDatabase = {
  /** The SQL earlier runs applied to this schema, oldest first: no file holds it. */
  history: string[]
  /** The migration files this database has applied. One it has not says nothing about it. */
  files: ReadonlySet<string>
  /** Whether a migration of this source was ever applied here, from a file or not. */
  hasApplied(source: string): boolean
  /** Where a name without a schema is created. SQLite has only one place. */
  currentSchema?: string
  /** The first schema of the connection as it was configured, before `db.schema` was put in front. */
  connectedTo?: string
  /** Tables the connection sees in the other schemas on its search path, and where. */
  elsewhere: ReadonlyMap<string, string>
  /** `db.schema` says where the tables belong, rather than the connection. */
  schemaConfigured?: boolean
  /** Apply SQL, asking its check probes of the rows first. */
  run(sql: string): Promise<void>
  /** Keep the SQL that was run in the database's own migration history. */
  record(label: string, sql: string): Promise<string>
} & (
  | { dialect: 'sqlite'; db: SyncSqliteDatabase }
  | { dialect: 'postgres'; client: PostgresQueryClient }
)

/** Sorts after a numbered file and by time; without `.sql`, as there is no file. */
function recordNames(): (label: string) => string {
  const at = new Date().toISOString().replace(/[-:.]/g, '')
  let count = 0
  return (label) => `${at}-${String(++count).padStart(2, '0')}-${label}`
}

const hashOf = (sql: string) => createHash('sha256').update(sql).digest('hex')

/**
 * Run `work` against the database inside one transaction, and keep what it did
 * only when `keep` says so. An error or a `false` leaves the database as it was.
 */
export async function withLiveDatabase<T>(
  target:
    | { dialect: 'sqlite'; db: SyncSqliteDatabase }
    | { dialect: 'postgres'; client: PostgresQueryClient; schema?: string },
  work: (live: LiveDatabase) => Promise<T>,
  keep: (result: T) => boolean
): Promise<T> {
  const exec = async (sql: string) => {
    if (target.dialect === 'sqlite') target.db.exec(sql)
    else if (target.client.exec) await target.client.exec(sql)
    else await target.client.query(sql)
  }
  const open =
    target.dialect === 'sqlite'
      ? openSqliteHistory(target.db)
      : openPostgresHistory(target.client, target.schema)

  if (target.dialect === 'sqlite') {
    // A second copy starting, or the app writing, is waited for rather than failed on.
    await exec('PRAGMA busy_timeout = 30000')
    await exec('BEGIN IMMEDIATE')
  } else {
    await exec('BEGIN')
    // "already exists, skipping" is news to nobody.
    await exec('SET LOCAL client_min_messages = warning')
  }
  try {
    const { insert, probe, ...known } = await open()
    const nameOf = recordNames()
    const result = await work({
      ...target,
      ...known,
      run: async (sql) => {
        await probe?.('db update', sql)
        await exec(sql)
      },
      record: async (label, sql) => {
        const name = nameOf(label)
        await insert(name, hashOf(sql), sql)
        return name
      },
    })
    await exec(keep(result) ? 'COMMIT' : 'ROLLBACK')
    return result
  } catch (error) {
    // The engine may have ended the transaction itself; the first error is the one to report.
    await exec('ROLLBACK').catch(() => {})
    throw error
  }
}

type OpenHistory = () => Promise<{
  history: string[]
  files: ReadonlySet<string>
  hasApplied(source: string): boolean
  currentSchema?: string
  connectedTo?: string
  elsewhere: ReadonlyMap<string, string>
  insert(name: string, hash: string, sql: string): Promise<void>
  probe?: (name: string, sql: string) => Promise<void>
}>

type HistoryRow = { name: string; sql: string | null; schema_name?: string }

/** Apps with a `db.schema` each can share a database, and what one declared says nothing about another's tables. */
const splitHistory = (rows: HistoryRow[], schema?: string) => ({
  history: rows.flatMap((row) =>
    row.sql === null || (schema && row.schema_name !== schema) ? [] : [row.sql]
  ),
  files: new Set(rows.flatMap((row) => (row.sql === null ? [row.name] : []))),
  hasApplied: (source: string) =>
    rows.some((row) => row.name.replace(/\.sql$/, '').endsWith(`-${source}`)),
})

const openSqliteHistory =
  (db: SyncSqliteDatabase): OpenHistory =>
  async () => {
    await new SqliteMigrationExecutor(db).ensureTrackingTable()
    const columns = db
      .prepare(`PRAGMA table_info(${MIGRATION_TRACKING_TABLE})`)
      .all() as { name: string }[]
    if (!columns.some(({ name }) => name === 'sql')) {
      db.exec(`ALTER TABLE ${MIGRATION_TRACKING_TABLE} ADD COLUMN sql TEXT`)
    }
    const rows = db
      .prepare(
        `SELECT name, sql FROM ${MIGRATION_TRACKING_TABLE} ORDER BY name`
      )
      .all() as HistoryRow[]
    return {
      ...splitHistory(rows),
      elsewhere: new Map(),
      insert: async (name, hash, sql) => {
        db.prepare(
          `INSERT INTO ${MIGRATION_TRACKING_TABLE} (name, hash, sql) VALUES (?, ?, ?)`
        ).run(name, hash, sql)
      },
    }
  }

const openPostgresHistory =
  (client: PostgresQueryClient, schema?: string): OpenHistory =>
  async () => {
    // Two copies of an app starting together would otherwise both plan the same change.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('${MIGRATION_TRACKING_TABLE}'))`
    )
    await new PostgresMigrationExecutor(client).ensureTrackingTable()
    // Named in full: the search path set below may find another app's first.
    const found = await client.query<{ name: string }>(
      `SELECT quote_ident(n.nspname) || '.' || quote_ident(c.relname) AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.oid = to_regclass('${MIGRATION_TRACKING_TABLE}')`
    )
    const table = found.rows[0]!.name
    await client.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS sql TEXT, ADD COLUMN IF NOT EXISTS schema_name TEXT`
    )
    const { rows } = await client.query<HistoryRow>(
      `SELECT name, sql, schema_name FROM ${table} ORDER BY name`
    )
    const currentSchema = async () =>
      (await client.query<{ name: string }>('SELECT current_schema() AS name'))
        .rows[0]!.name
    const connectedTo = await currentSchema()
    const ownSchema = schema ?? connectedTo
    if (schema) {
      // What names no schema, Better Auth's tables above all, belongs beside the
      // rest.
      await client.query(
        `SELECT set_config('search_path', quote_ident($1) || ', ' || current_setting('search_path'), true)`,
        [schema]
      )
    }
    const seen = await client.query<{ name: string; schema: string }>(
      `SELECT c.relname AS name, n.nspname AS schema
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p') AND pg_table_is_visible(c.oid)
         AND n.nspname = ANY(current_schemas(false)) AND n.nspname <> current_schema()`
    )
    return {
      ...splitHistory(rows, ownSchema),
      currentSchema: await currentSchema(),
      connectedTo,
      elsewhere: new Map(seen.rows.map((row) => [row.name, row.schema])),
      insert: async (name, hash, sql) => {
        await client.query(
          `INSERT INTO ${table} (name, hash, sql, schema_name) VALUES ($1, $2, $3, $4)`,
          [name, hash, sql, ownSchema]
        )
      },
      probe: checkProbeHook(
        'postgres',
        postgresProbeExecutor({
          query: (sql, params) => client.query(sql, params),
          // Its own transaction would end ours. A savepoint always undone also
          // takes the probe's statement timeout back.
          begin: async (handler) => {
            await client.query('SAVEPOINT pikku_probe')
            try {
              return await handler({
                query: (sql, params) => client.query(sql, params),
              })
            } finally {
              await client.query('ROLLBACK TO SAVEPOINT pikku_probe')
            }
          },
        })
      ),
    }
  }
