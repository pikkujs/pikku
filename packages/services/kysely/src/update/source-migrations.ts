import { tableCreationSql, tablesInSourceOrder } from '@pikku/migrator-sql'
import {
  addColumnStatements,
  orphanedColumnStatements,
  sqliteNowLiteral,
} from './column-statements.js'
import { hiddenTables } from './covered.js'
import type { ColumnInfo } from './db-introspector.js'
import type { DestructiveChange } from './declaration.js'
import type { PlanTarget } from './plan-target.js'
import {
  diffSchemas,
  orphanedRequiredColumns,
  qualifiedTableKey,
  quoteIdentifier,
  schemaQualifiedMatch,
  type DesiredSchema,
  type SchemaSource,
} from './schema-map.js'

/**
 * The schema of a live database Better Auth's tables are in: the first on the
 * search path, unless this app created them in another one before. Tables of the
 * same names that its history does not account for are another app's.
 */
export async function authSchema(
  target: PlanTarget,
  auth: DesiredSchema
): Promise<string | undefined> {
  const { currentSchema, elsewhere, hasApplied, connectedTo } = target.live!
  if (!currentSchema) return undefined
  const covered = await target.readSchema()
  const names = [...auth.tables.keys()]
  if (names.some((t) => covered.has(qualifiedTableKey(currentSchema, t)))) {
    return currentSchema
  }
  const seen = names.filter((t) => elsewhere.has(t))
  if (!hasApplied('better-auth')) {
    // One table can share a name by chance. Several are somebody's sign-in, and
    // this connection reads them until empty ones stand in front.
    if (seen.length > 1 && connectedTo === currentSchema) {
      throw new Error(
        `The database already has ${seen.join(', ')} in the schema ${elsewhere.get(seen[0]!)}, where this connection finds them, and nothing says who made them. ` +
          `If they are this app's, move them to ${currentSchema}. If not, connect with search_path set to ${currentSchema} alone.`
      )
    }
    return currentSchema
  }
  const other = seen.map((t) => elsewhere.get(t)).find(Boolean)
  if (!other || !target.live!.schemaConfigured) return currentSchema
  const missing = names.filter((t) => !covered.has(qualifiedTableKey(other, t)))
  if (missing.length > 0) {
    throw new Error(
      `Better Auth's tables are in the schema ${other}, and ${missing.join(', ')} would be created in ${currentSchema}. ` +
        'Move them to one schema first.'
    )
  }
  return other
}

export interface GeneratedMigration {
  source: string
  /** The file it was written to, or its name in a live database's history. */
  file: string
  /** Columns the migration adds that need a backfill decision before it is applied. */
  needsBackfill: string[]
  /**
   * Columns the migration drops or relaxes because the source no longer writes
   * them and they were NOT NULL with no default, so every insert failed.
   */
  orphaned: string[]
}

/**
 * Write a migration for each source the migrations do not yet cover. The
 * sources are Better Auth's and the runtime's; the tables a project and its
 * addons declare are planned separately, against what these write.
 */
export async function writeSourceMigrations(
  target: PlanTarget,
  sources: SchemaSource[]
): Promise<{
  upToDate: string[]
  written: GeneratedMigration[]
  /** Columns the migrations drop. A file is stopped on by `db migrate`; a live run has only this. */
  destructive: DestructiveChange[]
}> {
  const result = {
    upToDate: [] as string[],
    written: [] as GeneratedMigration[],
    destructive: [] as DestructiveChange[],
  }

  for (const source of sources) {
    // Re-read after each write: a migration just written for an earlier source
    // is part of what the next one is compared against.
    const columnIndexes = new Map<string, string[]>()
    const covered = await target.readSchema(columnIndexes)

    const { missingTables, missingColumns } = diffSchemas(
      source.desired.tables,
      covered,
      source.schema
    )
    const hidden = hiddenTables(target, missingTables, source.origin)
    if (hidden.length > 0) throw new Error(hidden.join('\n'))
    const orphans = orphanedRequiredColumns(
      source.desired.tables,
      covered,
      source.schema
    )
    if (
      missingTables.length === 0 &&
      missingColumns.length === 0 &&
      orphans.length === 0
    ) {
      result.upToDate.push(source.name)
      continue
    }

    // Matched the same way `diffSchemas` matches, qualifier and all. A project
    // that keeps its tables in a schema has them covered as `app.workflow_step`
    // while the declaration names them bare, so a strict `covered.has(t)` reads
    // "nothing is covered" and re-emits the whole schema over tables that are
    // already there — and a copy in some other schema is not that table, so it
    // must not count either.
    const partial = [...source.desired.tables.keys()].some((t) =>
      source.schema
        ? covered.has(qualifiedTableKey(source.schema, t))
        : covered.has(t) || schemaQualifiedMatch(covered, t) !== undefined
    )

    let body: string
    let needsBackfill: string[] = []
    const orphaned: string[] = []

    // The source's own SQL is already qualified when it can be; the delta below
    // is written here from bare introspected names, so it has to be qualified
    // to match, or it alters a table in whichever schema `search_path` finds.
    // Quoted, because the compiled SQL this delta has to line up with goes
    // through the schema builder and is quoted there. `db.schema: "App"` left
    // raw folds to `app`, so the delta would alter a table in a schema the
    // runtime never uses.
    const quote =
      target.dialect === 'postgres' ? quoteIdentifier : (name: string) => name
    const qualify = (table: string) =>
      source.schema
        ? `${quoteIdentifier(source.schema)}.${quote(table)}`
        : quote(table)

    if (!partial) {
      body = source.desired.sql
    } else {
      const statements: string[] = []
      for (const table of tablesInSourceOrder(
        source.desired.sql,
        missingTables
      )) {
        // A wholly new table is the first-time case in miniature: nothing to
        // diff against, and the source's own SQL already says exactly how to
        // build it. Rendering the column map instead would drop the primary
        // key, the foreign keys and the indexes — a table that applies cleanly
        // and is permanently wrong.
        const own = tableCreationSql(source.desired.sql, table)
        if (own.length > 0) {
          statements.push(own.join('\n\n'))
          continue
        }

        if (target.live) {
          throw new Error(
            `${source.origin} declares ${table}, but not the SQL that creates it`
          )
        }
        const columns = source.desired.tables.get(table)
        statements.push(
          `-- REVIEW: ${table} is new, and its CREATE TABLE could not be found in the\n` +
            `-- source's own SQL. The column list below carries no indexes, constraints\n` +
            `-- or foreign keys — copy the real statement over it before applying.\n` +
            `CREATE TABLE ${qualify(table)} (\n` +
            [...(columns?.values() ?? [])]
              .map(
                (c) =>
                  `  ${quote(c.name)} ${c.type}${c.notNull ? ' NOT NULL' : ''}`
              )
              .join(',\n') +
            '\n);'
        )
      }
      for (const { table, columns } of missingColumns) {
        const infos = columns
          .map((name) => source.desired.tables.get(table)?.get(name))
          .filter((c): c is ColumnInfo => c !== undefined)
        const added = addColumnStatements(
          qualify(table),
          infos,
          quote,
          target.live?.dialect === 'sqlite' &&
            target.live.db
              .prepare(`SELECT 1 FROM ${qualify(table)} LIMIT 1`)
              .all().length > 0
            ? sqliteNowLiteral
            : undefined
        )
        statements.push(...added.sql)
        needsBackfill.push(...added.needsBackfill)
      }
      for (const { table, columns } of orphans) {
        const dropped = orphanedColumnStatements(
          target.dialect,
          qualify(table),
          table,
          columns,
          columnIndexes,
          quote
        )
        statements.push(...dropped)
        if (target.dialect === 'sqlite') {
          result.destructive.push(
            ...columns.map((c) => ({
              kind: 'dropColumn' as const,
              table,
              column: c.name,
              what: `DROP COLUMN ${table}.${c.name}: its data is lost`,
            }))
          )
        }
        orphaned.push(...columns.map((c) => `${table}.${c.name}`))
      }
      body = statements.join('\n\n')
    }

    const header =
      `-- Generated by \`pikku db generate\` from ${source.origin}.\n` +
      '-- Re-run the command after changing that source.\n\n'
    await target.live?.run(body)
    const file = await target.keep(source.name, `${header}${body}\n`)
    result.written.push({ source: source.name, file, needsBackfill, orphaned })
  }

  return result
}
