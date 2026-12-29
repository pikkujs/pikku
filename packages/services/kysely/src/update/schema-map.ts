import type { ColumnInfo, DbIntrospector } from './db-introspector.js'

/**
 * Every table and its columns, keyed by the name the introspector reports.
 *
 * Carries the whole {@link ColumnInfo}, not just the names, because the same
 * map has to answer both "does this column exist" and "what would the statement
 * that adds it look like" — and a map of names can only answer the first.
 */
export type SchemaMap = Map<string, Map<string, ColumnInfo>>

export async function introspectorToMap(
  intro: DbIntrospector
): Promise<SchemaMap> {
  const map: SchemaMap = new Map()
  for (const [table, cols] of await intro.getAllColumns()) {
    map.set(table, new Map(cols.map((c) => [c.name, c])))
  }
  return map
}

/**
 * The tables and columns `desired` has that `actual` does not.
 *
 * `schema` is the one the desired bare names belong in, when the caller knows.
 * Given it, only that schema's copy of a table counts: a `workflow_step` in
 * `public` is a different table from the `app.workflow_step` a source with
 * `db.schema: "app"` wants, and letting it match would report the source
 * satisfied by a table its SQL never creates.
 */
export function diffSchemas(
  desired: SchemaMap,
  actual: SchemaMap,
  schema?: string
): {
  missingTables: string[]
  missingColumns: { table: string; columns: string[] }[]
} {
  const missingTables: string[] = []
  const missingColumns: { table: string; columns: string[] }[] = []

  for (const [table, cols] of desired) {
    const actualCols = schema
      ? actual.get(qualifiedTableKey(schema, table))
      : (actual.get(table) ?? schemaQualifiedMatch(actual, table))
    if (!actualCols) {
      missingTables.push(table)
      continue
    }
    const missing = [...cols.keys()].filter((c) => !actualCols.has(c))
    if (missing.length) missingColumns.push({ table, columns: missing })
  }
  return { missingTables, missingColumns }
}

/**
 * Columns the migrations gave a table that its source no longer declares, and
 * that no insert can satisfy: NOT NULL, no default, not a key. The source wrote
 * them once (Better Auth 1.7.0–1.7.2 required `account.issuer`; 1.7.3 stopped
 * writing it), so they are in the covered schema, and every insert into the table
 * fails until they are relaxed. `diffSchemas` cannot see this — it only looks for
 * what is missing — so a source that is otherwise "already covered" stays broken.
 */
export function orphanedRequiredColumns(
  desired: SchemaMap,
  actual: SchemaMap,
  schema?: string
): { table: string; columns: ColumnInfo[] }[] {
  const orphans: { table: string; columns: ColumnInfo[] }[] = []
  for (const [table, cols] of desired) {
    const actualCols = schema
      ? actual.get(qualifiedTableKey(schema, table))
      : (actual.get(table) ?? schemaQualifiedMatch(actual, table))
    if (!actualCols) continue
    const columns = [...actualCols.values()].filter(
      (c) =>
        !cols.has(c.name) &&
        c.notNull &&
        c.defaultValue === null &&
        !c.pk &&
        !c.generated
    )
    if (columns.length) orphans.push({ table, columns })
  }
  return orphans
}

/**
 * How an introspected schema map keys a table in a given schema.
 *
 * Introspection elides `public`, so the key for a table there is the bare name.
 * Anything else carries its qualifier.
 */
export function qualifiedTableKey(schema: string, table: string): string {
  return schema === 'public' ? table : `${schema}.${table}`
}

/** A PostgreSQL identifier, quoted so its casing survives the parser. */
export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/**
 * The one table in `actual` whose name matches `table` once its schema is
 * dropped, if there is exactly one.
 *
 * A migration that names no schema lands in whichever one is default, so a bare
 * desired name legitimately matches a qualified table. Only when it is
 * unambiguous: two candidates mean the shadowing bug, not a match.
 */
export function schemaQualifiedMatch(
  actual: SchemaMap,
  table: string
): Map<string, ColumnInfo> | undefined {
  if (table.includes('.')) return undefined
  const matches = [...actual.entries()].filter(([actualTable]) => {
    const parts = actualTable.split('.')
    return parts.length === 2 && parts[1] === table
  })
  if (matches.length !== 1) return undefined
  return matches[0][1]
}

/**
 * A schema somebody other than the project's own migrations defines — Better
 * Auth or the pikku runtime.
 *
 * Every such source answers the same two questions, which is what lets one
 * mechanism serve all of them: `tables` is what must exist, and `sql` is what
 * creates it.
 */
export interface DesiredSchema {
  tables: SchemaMap
  sql: string
}

/**
 * Which explicit indexes cover each column, keyed `table.column`. SQLite refuses
 * to drop a column an index names, so the migration that drops one has to drop
 * those first. Only `CREATE INDEX` ones (origin `c`): a column with a UNIQUE or
 * PRIMARY KEY constraint cannot be dropped at all, and is left alone.
 */
export function collectSqliteColumnIndexes(
  db: { prepare(sql: string): { all(): unknown[] } },
  schema: SchemaMap,
  out: Map<string, string[]>
): void {
  for (const table of schema.keys()) {
    const list = db
      .prepare(`PRAGMA index_list(${JSON.stringify(table)})`)
      .all() as { name: string; origin: string }[]
    for (const index of list) {
      if (index.origin !== 'c') continue
      const info = db
        .prepare(`PRAGMA index_info(${JSON.stringify(index.name)})`)
        .all() as { name: string | null }[]
      for (const col of info) {
        if (!col.name) continue
        const key = `${table}.${col.name}`
        out.set(key, [...(out.get(key) ?? []), index.name])
      }
    }
  }
}

/**
 * Something other than the project's own migrations that declares tables.
 *
 * Better Auth or the pikku runtime. They differ only in where the
 * declaration comes from; once materialized they answer the same two questions,
 * which is what lets one generator serve all of them.
 */
export interface SchemaSource {
  /**
   * Labels the generated migration and every report line about it.
   *
   * Part of the contract: change it and the migration written under the old
   * name is orphaned, so `db generate` writes the tables a second time.
   */
  name: string
  desired: DesiredSchema
  /** Prose for the migration header, saying where the SQL came from. */
  origin: string
  /**
   * The schema this source's SQL is qualified into, when it is.
   *
   * Carried per source rather than read off the resolved database because only
   * the sources pikku compiles can honour it. Better Auth writes its own
   * migration SQL through its own migrator and the runtime ships SQL as text —
   * neither goes through the schema builder, so neither can be qualified from
   * here, and claiming otherwise on their behalf would emit a delta that names
   * a table in a schema their `CREATE TABLE` never put it in.
   */
  schema?: string
}

/** The columns of `table` in `schema`, matched the way `diffSchemas` matches. */
export const coveredTable = (
  covered: SchemaMap,
  table: string,
  schema?: string
): Map<string, ColumnInfo> | undefined =>
  schema
    ? covered.get(qualifiedTableKey(schema, table))
    : (covered.get(table) ?? schemaQualifiedMatch(covered, table))
