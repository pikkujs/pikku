import { DESTRUCTIVE_MIGRATION_MARKER } from '@pikku/migrator-sql'
import {
  isSqliteIsoNow,
  sqliteBackfillDefault,
} from './collection-timestamps.js'
import type { ColumnInfo } from './db-introspector.js'
import type { PlanTarget } from './plan-target.js'

/**
 * The definition of a collection date column added to a table that exists.
 * SQLite refuses a non-constant default there (`CURRENT_TIMESTAMP`, or the ISO
 * expression a collection date has in a new table), so the rows the table has
 * take the time of this migration as a literal, which is also how the column is
 * backfilled. Only the created and updated dates of a collection table get this;
 * any other column keeps its definition (and sqlite's refusal, if it has one).
 * The column keeps that default for an insert that leaves it out; the collections
 * functions always stamp it, and a table created from scratch has the real one.
 */
export const addedColumn = (
  dialect: string,
  definition: string,
  stamped: boolean,
  backfill: string
): string =>
  dialect === 'sqlite' && stamped
    ? definition.replace(
        /\bdefault\s+(?:CURRENT_TIMESTAMP\b|\(strftime\([^)]*\)\))/i,
        `default ${backfill}`
      )
    : definition

/**
 * Render the columns a table is missing as `ALTER TABLE … ADD COLUMN`.
 *
 * A column that is `NOT NULL` with no default cannot be added to a table that
 * already has rows — the value for those rows is a decision only the author can
 * make. Rather than guessing one or quietly dropping the constraint, the
 * statement is emitted with the problem written above it, so it surfaces during
 * the review the command already asks for.
 */
export function addColumnStatements(
  table: string,
  columns: ColumnInfo[],
  quote: (name: string) => string,
  /** What stands in for a default SQLite cannot give the rows that are there. */
  backfill?: (defaultValue: string) => string | undefined
): { sql: string[]; needsBackfill: string[] } {
  const sql: string[] = []
  const after: string[] = []
  const needsBackfill: string[] = []

  for (const column of columns) {
    const parts = [
      `ALTER TABLE ${table} ADD COLUMN ${quote(column.name)} ${column.type}`,
    ]
    if (column.defaultValue !== null) {
      const literal = backfill?.(column.defaultValue)
      parts.push(`DEFAULT ${literal ?? column.defaultValue}`)
      if (literal) {
        // SQLite cannot give the column its real default any more, so a row that
        // leaves it out would be dated to this update.
        after.push(
          `CREATE TRIGGER ${quote(`${table}_${column.name}_now`)} AFTER INSERT ON ${table}\n` +
            `WHEN NEW.${quote(column.name)} = ${literal} BEGIN\n` +
            `  UPDATE ${table} SET ${quote(column.name)} = ${column.defaultValue} WHERE rowid = NEW.rowid;\nEND;`
        )
      }
    }
    if (column.notNull) parts.push('NOT NULL')

    if (column.notNull && column.defaultValue === null) {
      needsBackfill.push(`${table}.${column.name}`)
      sql.push(
        `-- REVIEW: ${column.name} is NOT NULL with no default. This fails if ${table} has rows.\n` +
          `-- Add a default, or split this into: add nullable, backfill, then set NOT NULL.\n` +
          `${parts.join(' ')};`
      )
    } else {
      sql.push(`${parts.join(' ')};`)
    }
  }

  return { sql: [...sql, ...after], needsBackfill }
}

/** The time now, spelled as `defaultValue` would, when that is a default SQLite computes. */
export const sqliteNowLiteral = (defaultValue: string): string | undefined => {
  if (/^\(?\s*CURRENT_TIMESTAMP\s*\)?$/i.test(defaultValue)) {
    return `'${new Date().toISOString().slice(0, 19).replace('T', ' ')}'`
  }
  return isSqliteIsoNow(defaultValue) ? sqliteBackfillDefault() : undefined
}

/**
 * Drop one column, marked destructive with `reason`. SQLite refuses to drop a
 * column an index still names, so its indexes go first; the other engines
 * drop (or shrink) their own, and a primary key, unique, foreign key or check
 * that cannot go with the column fails the statement, which no flag overrides.
 */
export function dropColumnStatements(
  dialect: PlanTarget['dialect'],
  qualified: string,
  table: string,
  column: string,
  reason: string,
  columnIndexes: Map<string, string[]>,
  quote: (name: string) => string,
  droppedIndexes: Set<string> = new Set()
): string[] {
  // An index over two dropped columns goes once: the second DROP INDEX would fail.
  const indexes = (
    dialect === 'sqlite' ? (columnIndexes.get(`${table}.${column}`) ?? []) : []
  ).filter((index) => !droppedIndexes.has(index))
  for (const index of indexes) droppedIndexes.add(index)
  return [
    `${DESTRUCTIVE_MIGRATION_MARKER}${reason}`,
    ...indexes.map((index) => `DROP INDEX ${quote(index)};`),
    `ALTER TABLE ${qualified} DROP COLUMN ${quote(column)};`,
  ]
}

/**
 * The statements that stop an orphaned required column failing every insert.
 *
 * PostgreSQL relaxes it — the column and what it holds stay, only the
 * constraint goes. SQLite cannot change a column's constraints, so it is
 * dropped, indexes first (SQLite refuses to drop a column an index still names),
 * and the statement is marked destructive: what the column held is lost.
 */
export function orphanedColumnStatements(
  dialect: PlanTarget['dialect'],
  qualified: string,
  table: string,
  columns: ColumnInfo[],
  columnIndexes: Map<string, string[]>,
  quote: (name: string) => string
): string[] {
  const statements: string[] = []
  const droppedIndexes = new Set<string>()
  for (const column of columns) {
    const note =
      `-- ${table}.${column.name} is NOT NULL with no default, and its source no longer\n` +
      `-- declares it, so nothing inserts it and every insert into ${table} fails.\n`
    if (dialect === 'postgres') {
      statements.push(
        `${note}ALTER TABLE ${qualified} ALTER COLUMN ${quote(column.name)} DROP NOT NULL;`
      )
      continue
    }
    statements.push(
      note +
        dropColumnStatements(
          dialect,
          qualified,
          table,
          column.name,
          `DROP COLUMN ${table}.${column.name}: its data is lost`,
          columnIndexes,
          quote,
          droppedIndexes
        ).join('\n')
    )
  }
  return statements
}
