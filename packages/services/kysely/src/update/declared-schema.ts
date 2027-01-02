import type { ColumnInfo } from './db-introspector.js'
import type { LoadedDeclaration, MigrationRecords } from './declaration.js'
import {
  planMigrations,
  updateLiveDatabase,
  type GenerateResult,
  type UpdateApproval,
} from './generate.js'
import { unmetNeeds } from './plan-declared-tables.js'
import { liveTarget } from './plan-target.js'
import {
  quoteIdentifier,
  type DesiredSchema,
  type SchemaMap,
  type SchemaSource,
} from './schema-map.js'

/**
 * The schema the SQL of a {@link DeclaredSchema} is written for. Which one the
 * tables belong in is only known on the machine that has the database.
 */
export const SCHEMA_PLACEHOLDER = '__pikku_schema__'

interface WrittenSchema {
  tables: [table: string, columns: ColumnInfo[]][]
  sql: string
}

/**
 * Everything a project declares, worked out where the project is and written
 * down, so a machine with no project and no scratch database can plan with it.
 */
export type DeclaredSchema =
  | {
      engine: 'sqlite' | 'postgres'
      /** `db.schema`, when the project sets it. */
      schema?: string
      sources: (WrittenSchema & Pick<SchemaSource, 'name' | 'origin'>)[]
      declaration: LoadedDeclaration | null
      declared: WrittenSchema
      /** What the project's migration files say was declared, for a database they made. */
      records: MigrationRecords
    }
  /** Why it could not be worked out, for whoever asks for an update. */
  | { engine: 'sqlite' | 'postgres'; problems: string[] }

export const writeSchema = ({ tables, sql }: DesiredSchema): WrittenSchema => ({
  tables: [...tables].map(([table, columns]) => [table, [...columns.values()]]),
  sql,
})

const readTables = (tables: WrittenSchema['tables']): SchemaMap =>
  new Map(
    tables.map(([table, columns]) => [
      table,
      new Map(columns.map((column) => [column.name, column])),
    ])
  )

/** `pikku db update` for a build that carries its {@link DeclaredSchema}. */
export async function updateFromDeclaredSchema(
  database: Parameters<typeof updateLiveDatabase>[0],
  declared: DeclaredSchema,
  migrationsDir: string,
  options: UpdateApproval = {}
): Promise<GenerateResult> {
  if ('problems' in declared) {
    return {
      upToDate: [],
      written: [],
      notes: [],
      destructive: [],
      refusals: declared.problems,
    }
  }
  return updateLiveDatabase(
    database.dialect === 'postgres'
      ? { ...database, schema: declared.schema }
      : database,
    async (live) => {
      const target = liveTarget(live, {
        schema: declared.schema,
        rootDir: migrationsDir,
        migrationsDir,
        records: declared.records,
      })
      const read = ({ tables, sql }: WrittenSchema): DesiredSchema => ({
        tables: readTables(tables),
        sql: target.schema
          ? sql.replaceAll(quoteIdentifier(SCHEMA_PLACEHOLDER), () =>
              quoteIdentifier(target.schema!)
            )
          : sql,
      })
      return planMigrations(
        target,
        {
          sources: declared.sources.map(({ name, origin, ...schema }) => ({
            name,
            origin,
            desired: read(schema),
            schema: target.schema,
          })),
          declaration: declared.declaration,
          materialize: async (declaration, covered, schemaName) => {
            const refusals = unmetNeeds(declaration, covered, schemaName)
            return refusals.length > 0
              ? { refusals, notes: [] }
              : { desired: read(declared.declared), refusals, notes: [] }
          },
        },
        options
      )
    }
  )
}

/**
 * The planner's messages name the migrations, and send people to write one.
 * An update read the database, and no file would be applied.
 */
export const aboutDatabase = (message: string): string =>
  message
    .replace(/ in a migration(?= (or|before) )/g, ' with SQL of your own')
    .replace(/so write that migration/g, 'so run the SQL for it yourself')
    .replace(/^The migration for/, 'The update for')
    .replace(/no migration creates it/g, 'the database does not have it')
    .replace(
      /neither it nor any migration creates/g,
      'neither it creates nor the database has'
    )
    .replace(
      /a person writes .*?(?=\.(\s|$))/gi,
      'run the SQL for it on the database yourself'
    )
    .replaceAll('the migrations have', 'the database has')
    .replaceAll('the migrations hold', 'the database holds')
    .replaceAll('the migrations do not', 'the database does not')
    .replaceAll('the migrations', 'the database')
