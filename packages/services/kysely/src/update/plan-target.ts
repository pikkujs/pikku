import type { SyncSqliteDatabase } from '@pikku/migrator-sql/sqlite'
import type { LiveDatabase, PostgresQueryClient } from './live-database.js'
import { collectSqliteColumnIndexes, introspectorToMap } from './schema-map.js'
import type { SchemaMap } from './schema-map.js'
import { TABLES_FILE, type MigrationRecords } from './declaration.js'
import { PostgresIntrospector } from './postgres-introspector.js'
import { SqliteIntrospector } from './sqlite-introspector.js'

/**
 * The database a plan is made against. The planner does not know whether that
 * is a throwaway one the migration files were replayed into, or the one people
 * use, open in a transaction ({@link liveTarget}).
 */
export interface PlanTarget {
  dialect: 'sqlite' | 'postgres'
  /** The Postgres schema the declared tables belong in. */
  schema?: string
  rootDir: string
  migrationsDir: string
  live?: LiveDatabase
  /** What a shipped build carries of the project's migration files. */
  records?: MigrationRecords
  readSqlite<T>(read: (db: SyncSqliteDatabase) => T | Promise<T>): Promise<T>
  readPostgres<T>(read: (client: PostgresQueryClient) => Promise<T>): Promise<T>
  /** What exists. On SQLite, `columnIndexes` is filled with the indexes that name each column. */
  readSchema(columnIndexes?: Map<string, string[]>): Promise<SchemaMap>
  /** The version of the server the plan will run on, when it is not the one the plan is tried on. */
  serverVersion?(): Promise<string>
  /** Apply the SQL on top of what exists and read what that gives, or say why it does not apply. */
  rehearse(bodies: string[]): Promise<SchemaMap | { problem: string }>
  /** Write a migration down, and say under which name. */
  keep(label: string, sql: string): Promise<string>
}

export async function postgresSchemaMap(
  client: PostgresQueryClient
): Promise<SchemaMap> {
  return introspectorToMap(new PostgresIntrospector(client))
}

export async function sqliteSchemaMap(
  db: SyncSqliteDatabase,
  columnIndexes?: Map<string, string[]>
): Promise<SchemaMap> {
  const map = await introspectorToMap(new SqliteIntrospector(db))
  if (columnIndexes) collectSqliteColumnIndexes(db, map, columnIndexes)
  return map
}

/**
 * Plan against the open database itself. It is its own rehearsal: its
 * transaction is only kept when nothing is refused.
 */
export function liveTarget(
  live: LiveDatabase,
  project: {
    schema?: string
    rootDir: string
    migrationsDir: string
    records?: MigrationRecords
  }
): PlanTarget {
  const wrong = (dialect: string): never => {
    throw new Error(`The open database is ${live.dialect}, not ${dialect}`)
  }
  const readSchema = (columnIndexes?: Map<string, string[]>) =>
    live.dialect === 'sqlite'
      ? sqliteSchemaMap(live.db, columnIndexes)
      : postgresSchemaMap(live.client)
  return {
    ...project,
    dialect: live.dialect,
    // Named, so a table of the same name in another schema is not taken for ours.
    ...(live.dialect === 'postgres'
      ? { schema: project.schema ?? live.currentSchema }
      : {}),
    live: { ...live, schemaConfigured: project.schema !== undefined },
    readSqlite: async (read) =>
      live.dialect === 'sqlite' ? read(live.db) : wrong('sqlite'),
    readPostgres: async (read) =>
      live.dialect === 'postgres' ? read(live.client) : wrong('postgres'),
    readSchema,
    serverVersion: () =>
      live.dialect === 'postgres'
        ? live.client
            .query<{ v: string }>(
              "select current_setting('server_version_num') as v"
            )
            .then(({ rows }) => rows[0]?.v ?? '')
        : wrong('postgres'),
    rehearse: async (bodies) => {
      try {
        for (const body of bodies) await live.run(body)
      } catch (error: any) {
        return {
          problem: `The change to ${TABLES_FILE} cannot be made to this database: ${error.message}.`,
        }
      }
      return readSchema()
    },
    keep: (label, sql) => live.record(label, sql),
  }
}
