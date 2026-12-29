import { renameExpressionColumns } from './check-enums.js'
import {
  coveredForeignKeyNames,
  coveredIndexes,
  coveredNotNulls,
  coveredUpdateRules,
} from './covered.js'
import {
  TABLES_FILE,
  type ColumnRename,
  type DestructiveChange,
  type LoadedDeclaration,
  type TableRename,
} from './declaration.js'
import type { PlanTarget } from './plan-target.js'
import {
  coveredTable,
  qualifiedTableKey,
  type SchemaMap,
} from './schema-map.js'
import { snakeCase } from './snake-case.js'
import {
  columnRenameStatements,
  tableRenameStatements,
} from './table-rename.js'

/** A `renamedFrom` whose old name is not there, nor its new one: a table, or a column of `table`. */
export type UnmatchedRename = { table?: string; from: string; to: string }

/**
 * A database that missed a version can hold a name older than the one
 * `renamedFrom` gives, and a single name does not say whether there was one. A
 * list does, so it never gets here. What would be dropped may then be what was renamed, and
 * a yes to the drop would be a yes to losing rows that only had to move.
 */
export const skippedRenames = (
  unmatched: UnmatchedRename[],
  destructive: DestructiveChange[],
  /** Nothing says which tables were declared, so none can be seen to be dropped. */
  recordLost = false
): string[] =>
  unmatched.flatMap(({ table, from, to }) => {
    const lost = destructive.filter((d) =>
      table
        ? d.kind === 'dropColumn' && d.table === table
        : d.kind === 'dropTable'
    )
    const at = (name: string) => (table ? `${table}.${name}` : name)
    return lost.length === 0 && (table || !recordLost)
      ? []
      : [
          `${at(to)} is declared renamedFrom '${from}', which this database does not have, and ` +
            (lost.length > 0
              ? `${lost.map((d) => at(d.column ?? d.table)).join(', ')} would be dropped. `
              : `the migration file that says which tables it had is gone, so an older name cannot be ruled out. `) +
            `List every name ${at(to)} has had, renamedFrom: ['${from}', ...], so what it holds is kept, or renamedFrom: ['${from}'] if there was no other.`,
        ]
  })

/**
 * Read a table's `renamedFrom` against what the migrations hold, and move the
 * table in `covered` to its new name the way the migration will, so what is
 * compared with it afterwards sees one table that moved rather than a table that
 * is gone and a new one. Run before the columns' renames, which name the table
 * as it will be.
 *
 * Returns the renames still to be written. A table renamed already (the new name
 * is there, the old one is not) is said, because the declaration still carries
 * it. A name that matches nothing, with no table of the new name either, is
 * refused: a table is never created by a rename that found nothing to rename.
 */
export function applyTableRenames(
  renames: TableRename[],
  covered: SchemaMap,
  columnIndexes: Map<string, string[]>,
  schemaName: string | undefined,
  /**
   * The tables a live database had declared. There a rename stays declared for
   * the databases that have not had it yet, so having it, or never having had
   * the old table, is ordinary.
   */
  declaredBefore?: ReadonlySet<string>,
  /** The database was updated live before, so `declaredBefore` leaves nothing out. */
  complete = false
): {
  pending: TableRename[]
  unmatched: UnmatchedRename[]
  notes: string[]
  refusals: string[]
} {
  const out = {
    pending: [] as TableRename[],
    unmatched: [] as UnmatchedRename[],
    notes: [] as string[],
    refusals: [] as string[],
  }
  const keyOf = (table: string): string | undefined => {
    const direct = schemaName ? qualifiedTableKey(schemaName, table) : table
    if (covered.has(direct)) return direct
    if (schemaName) return undefined
    const matches = [...covered.keys()].filter((key) => {
      const parts = key.split('.')
      return parts.length === 2 && parts[1] === table
    })
    return matches.length === 1 ? matches[0] : undefined
  }
  for (const { from: last, to, names } of renames) {
    const newKey = keyOf(to)
    const there = (names ?? [last]).filter((name) => keyOf(name))
    // Beside the new table, or beside each other, only one that was declared is ours.
    const held =
      declaredBefore && (complete || newKey || there.length > 1)
        ? there.filter((name) => declaredBefore.has(name))
        : there
    const from = held[0] ?? last
    const oldKey = held.length > 0 ? keyOf(from) : undefined
    if (newKey && !oldKey && (declaredBefore || names)) continue
    if (
      held.length > 1 ||
      (there.length > 1 && !complete && !newKey && !oldKey)
    ) {
      out.refusals.push(
        `${to} is declared renamedFrom ${there.join(' and ')}, and the migrations have ${there.length} of them. ` +
          `generate cannot tell which one to keep: a person moves the rows and drops the others.`
      )
    } else if (oldKey && newKey) {
      out.refusals.push(
        `${to} is declared renamedFrom '${from}', but the migrations have both tables. ` +
          `generate cannot tell which one to keep: a person moves the rows and drops one.`
      )
    } else if (oldKey) {
      covered.set(
        `${oldKey.slice(0, oldKey.length - from.length)}${to}`,
        covered.get(oldKey)!
      )
      covered.delete(oldKey)
      for (const [key, names] of [...columnIndexes]) {
        if (key.startsWith(`${from}.`)) {
          columnIndexes.delete(key)
          columnIndexes.set(`${to}.${key.slice(from.length + 1)}`, names)
        }
      }
      out.pending.push({ from, to })
    } else if (newKey) {
      out.notes.push(
        `${to} is already renamed from '${from}' by an applied migration: delete renamedFrom from ${TABLES_FILE}.`
      )
    } else if (names) {
      // All the names it ever had, and none is here: it is new.
      continue
    } else if (declaredBefore) {
      out.unmatched.push({ from, to })
    } else {
      out.refusals.push(
        `${to} is declared renamedFrom '${from}', but the migrations have no table of that name, and none called ${to}.`
      )
    }
  }
  return out
}

/**
 * Read `renamedFrom` against what the migrations hold, and rename the columns in
 * `covered` the way the migration will, so everything compared with it afterwards
 * sees a column that moved rather than one that is gone and one that is new.
 *
 * Returns the renames still to be written. One already applied (the new name is
 * there, the old one is not) is said, because the declaration still carries it.
 */
export function applyRenames(
  renames: ColumnRename[],
  covered: SchemaMap,
  columnIndexes: Map<string, string[]>,
  schemaName: string | undefined
): {
  pending: ColumnRename[]
  unmatched: UnmatchedRename[]
  notes: string[]
  refusals: string[]
} {
  const out = {
    pending: [] as ColumnRename[],
    unmatched: [] as UnmatchedRename[],
    notes: [] as string[],
    refusals: [] as string[],
  }
  for (const { table, from: last, to, names } of renames) {
    const actual = coveredTable(covered, table, schemaName)
    if (!actual) continue
    const held = (names ?? [last]).filter((name) => actual.has(name))
    const from = held[0] ?? last
    const rename = { table, from, to }
    const old = actual.get(from)
    if (!old && names) continue
    if (held.length > 1) {
      out.refusals.push(
        `${table}.${to} is declared renamedFrom ${held.join(' and ')}, and the migrations have ${held.length} of them. ` +
          `generate cannot tell which one to keep: a person moves the data and drops the others.`
      )
    } else if (old && actual.has(to)) {
      out.refusals.push(
        `${table}.${to} is declared renamedFrom '${from}', but the migrations have both columns. ` +
          `generate cannot tell which one to keep: a person moves the data and drops one.`
      )
    } else if (old) {
      actual.delete(from)
      actual.set(to, { ...old, name: to })
      const names = new Map([[from, to]])
      for (const info of actual.values()) {
        if (info.generationExpression)
          info.generationExpression = renameExpressionColumns(
            info.generationExpression,
            names
          )
      }
      const indexes = columnIndexes.get(`${table}.${from}`)
      if (indexes) {
        columnIndexes.delete(`${table}.${from}`)
        columnIndexes.set(`${table}.${to}`, indexes)
      }
      out.pending.push(rename)
    } else if (actual.has(to)) {
      out.notes.push(
        `${table}.${to} is already renamed from '${from}' by an applied migration: delete renamedFrom from ${TABLES_FILE}.`
      )
    } else {
      out.unmatched.push(rename)
      out.notes.push(
        `${table}.${to} is declared renamedFrom '${from}', but no column of that name exists, so it is a new column.`
      )
    }
  }
  return out
}

/** The statements for every rename still to be written, with what they keep. */
export async function renameStatementsFor(
  target: PlanTarget,
  renames: { tables: TableRename[]; columns: ColumnRename[] },
  declaration: LoadedDeclaration,
  desiredSql: string,
  quote: (name: string) => string,
  qualify: (table: string) => string,
  schemaName: string | undefined
): Promise<{
  tables: string[]
  columns: string[]
  kept: Set<string>
  gone: Set<string>
}> {
  const out = {
    tables: [] as string[],
    columns: [] as string[],
    kept: new Set<string>(),
    gone: new Set<string>(),
  }
  if (renames.tables.length + renames.columns.length === 0) return out
  const existing = {
    indexes: await coveredIndexes(target),
    triggers: new Set(
      (await coveredUpdateRules(target)).triggers.map((t) => t.name)
    ),
    foreignKeys: await coveredForeignKeyNames(target),
    notNulls: await coveredNotNulls(target),
  }
  const declared = Object.fromEntries(
    Object.entries(declaration.schema.tables).map(([name, table]) => [
      snakeCase(name),
      table,
    ])
  )
  const shared = {
    dialect: target.dialect,
    existing,
    quote,
    qualify,
    qualifyObject: (name: string) =>
      schemaName ? `${quote(schemaName)}.${quote(name)}` : quote(name),
  }
  for (const rename of renames.tables) {
    const result = tableRenameStatements({
      ...shared,
      rename,
      declaration: declared[rename.to]!,
      desiredSql,
    })
    out.tables.push(...result.statements)
    for (const name of result.kept) out.kept.add(name)
  }
  for (const table of new Set(renames.columns.map((r) => r.table))) {
    const result = columnRenameStatements({
      ...shared,
      table,
      oldTable: renames.tables.find((r) => r.to === table)?.from ?? table,
      renames: renames.columns.filter((r) => r.table === table),
      declaration: declared[table]!,
    })
    out.columns.push(...result.statements)
    for (const name of result.kept) out.kept.add(name)
    for (const name of result.gone) out.gone.add(name)
  }
  return out
}
