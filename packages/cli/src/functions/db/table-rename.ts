import {
  splitStatements,
  statementShape,
  tableDefinitions,
} from '@pikku/migrator-sql'
import { onUpdateTriggerName } from '@pikku/kysely'
import type { TablesDeclaration } from '@pikku/core/db'
import { snakeCase } from './snake-case.js'
import type { ColumnRename, TableRename } from './table-declaration.js'

/** The most bytes an identifier can have on postgres. */
const MAX_NAME_BYTES = 63

type Dialect = 'sqlite' | 'postgres'

/** A name as the database holds it: Postgres cuts one that is too long. */
export const storedName = (dialect: Dialect, name: string): string =>
  dialect === 'postgres'
    ? Buffer.from(name).subarray(0, MAX_NAME_BYTES).toString()
    : name

/** What the migrations hold, by name: what a table rename may find to rename. */
export interface ExistingObjects {
  /** Every index, which on postgres includes those behind a key. */
  indexes: Set<string>
  triggers: Set<string>
  /** Foreign key constraints by name, which postgres has and sqlite does not. */
  foreignKeys: Set<string>
  /**
   * The named NOT NULL constraints each table holds, by table and then column,
   * as Postgres 18 and later keep them in `pg_constraint`. Empty on every other
   * engine and on older Postgres. It only says what the constraint is called
   * when it is known; the rename is written either way, guarded, so the
   * migration does not depend on which server generated it.
   */
  notNulls: Map<string, Map<string, string>>
}

/** One thing the engine names after a table, as it is named now and as a fresh create names it. */
interface Named {
  kind: 'index' | 'constraint' | 'trigger' | 'foreignKey' | 'notNull'
  from: string
  to: string
  /** The column a NOT NULL constraint belongs to. */
  column?: string
}

/**
 * The names a table's declaration gives, or the engine gives it by default, that
 * start with the table's name. A name written in the declaration is the
 * author's, not derived from the table, so it is never in the list.
 */
function derivedNames(
  dialect: Dialect,
  table: string,
  declaration: TablesDeclaration[string],
  desiredSql: string
): {
  kind: Named['kind']
  name: string
  column?: string
}[] {
  const explicit = new Set<string>()
  for (const key of [declaration.primaryKey, ...(declaration.unique ?? [])]) {
    if (key && !Array.isArray(key) && 'name' in key) explicit.add(key.name)
  }
  for (const index of declaration.indexes ?? []) {
    if (index.name) explicit.add(index.name)
  }

  const names: {
    kind: Named['kind']
    name: string
    column?: string
  }[] = []
  for (const statement of splitStatements(desiredSql)) {
    const shape = statementShape(statement)
    if (shape.kind === 'index' && shape.table === table) {
      names.push({ kind: 'index', name: shape.name })
    } else if (shape.kind === 'trigger' && shape.table === table) {
      names.push({ kind: 'trigger', name: shape.name })
    }
  }
  const keyed =
    dialect === 'sqlite' ? [] : tableDefinitions(desiredSql, table).constraints
  for (const constraint of keyed) {
    const named =
      /^constraint\s+["`]([^"`]+)["`]\s+(primary key|unique)\b/i.exec(
        constraint
      )
    if (!named) continue
    names.push({ kind: 'constraint', name: named[1]! })
  }

  if (dialect === 'postgres') {
    // A column is NOT NULL when it says `required`, or is part of the primary
    // key, which makes it so whether or not it says so.
    const key = declaration.primaryKey
    const keyColumns = new Set(
      (key === undefined ? [] : 'columns' in key ? key.columns : key).map(
        snakeCase
      )
    )
    for (const [column, entry] of Object.entries(declaration.columns)) {
      const c = snakeCase(column)
      if (entry.required || entry.primaryKey || keyColumns.has(c)) {
        names.push({
          kind: 'notNull',
          name: `${table}_${c}_not_null`,
          column: c,
        })
      }
      if (entry.primaryKey && !declaration.primaryKey) {
        names.push({ kind: 'constraint', name: `${table}_pkey` })
      }
      if (entry.unique)
        names.push({ kind: 'constraint', name: `${table}_${c}_key` })
      if (entry.references) {
        names.push({ kind: 'foreignKey', name: `${table}_${c}_fkey` })
      }
    }
  }
  return names.filter(({ name }) => !explicit.has(name))
}

/**
 * Rename a constraint only where the table has it under that name: Postgres 18
 * names a NOT NULL, older servers do not. The same text runs everywhere.
 */
function guardedConstraintRename(
  newTable: string,
  from: string,
  to: string,
  /** `pg_constraint.contype`: `n` for NOT NULL, `f` for a foreign key. */
  type: 'n' | 'f',
  quote: (name: string) => string
): string {
  const literal = (text: string) => `'${text.replace(/'/g, "''")}'`
  const body = [
    `IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ${literal(newTable)}::regclass AND conname = ${literal(from)} AND contype = '${type}') THEN`,
    `ALTER TABLE ${newTable} RENAME CONSTRAINT ${quote(from)} TO ${quote(to)};`,
    'END IF;',
  ].join(' ')
  const tag = body.includes('$$') ? '$pikku$' : '$$'
  return `DO ${tag} BEGIN ${body} END ${tag};`
}

export interface TableRenameSql {
  /** In the order they run, all in the file that renames. */
  statements: string[]
  /** The indexes and triggers that now carry the new table's name, which the additions must not create again. */
  kept: Set<string>
}

/**
 * The statements that rename one table and what its name reaches, so the schema
 * afterwards is the one a fresh create writes.
 *
 * Postgres renames each index, key and trigger in place. SQLite has no
 * rename for an index or a trigger, so the old one is dropped before the table
 * moves and the additions create it under the new name; the keys it keeps
 * automatically follow the table. A name only moves when the migrations hold it
 * under the old name and not yet under the new one.
 */
export function tableRenameStatements(options: {
  dialect: Dialect
  rename: TableRename
  declaration: TablesDeclaration[string]
  desiredSql: string
  existing: ExistingObjects
  quote: (name: string) => string
  qualify: (table: string) => string
  /** Postgres qualifies an index with its schema; the others do not. */
  qualifyObject: (name: string) => string
}): TableRenameSql {
  const { dialect, rename, declaration, desiredSql, existing, quote } = options
  const { from, to } = rename
  const prefix = `${to}_`
  const present = (kind: Named['kind'], name: string) =>
    (kind === 'trigger'
      ? existing.triggers
      : kind === 'foreignKey'
        ? existing.foreignKeys
        : existing.indexes
    ).has(name.toLowerCase())
  const moved: Named[] = derivedNames(dialect, to, declaration, desiredSql)
    .filter(({ name }) => name.startsWith(prefix))
    .map(({ kind, name, column }) => ({
      kind,
      to: name,
      // A NOT NULL constraint the old table holds on that column is renamed by
      // what it is called there, which covers a name Postgres shortened or
      // numbered. Otherwise it is the name a fresh create would have given it.
      from:
        (kind === 'notNull' && column
          ? existing.notNulls.get(from)?.get(column)
          : undefined) ?? `${from}_${name.slice(prefix.length)}`,
    }))
    .filter(
      (object) =>
        Buffer.byteLength(object.from) <= MAX_NAME_BYTES &&
        Buffer.byteLength(object.to) <= MAX_NAME_BYTES &&
        // A NOT NULL rename is written whatever the scratch database holds, and
        // guarded in the SQL, because only the target server knows whether it
        // names them.
        (object.kind === 'notNull' ||
          (present(object.kind, object.from) &&
            !present(object.kind, object.to)))
    )

  const statements: string[] = []
  const kept = new Set<string>()
  const renameTable = `ALTER TABLE ${options.qualify(from)} RENAME TO ${quote(to)};`
  const newTable = options.qualify(to)

  if (dialect === 'sqlite') {
    for (const object of moved) {
      statements.push(
        object.kind === 'trigger'
          ? `DROP TRIGGER ${quote(object.from)};`
          : `DROP INDEX ${quote(object.from)};`
      )
    }
    statements.push(renameTable)
    return { statements, kept }
  }

  statements.push(renameTable)
  for (const object of moved) {
    if (dialect === 'postgres' && object.kind === 'notNull') {
      statements.push(
        guardedConstraintRename(newTable, object.from, object.to, 'n', quote)
      )
      continue
    }
    kept.add(object.to.toLowerCase())
    if (object.kind === 'index') {
      statements.push(
        `ALTER INDEX ${options.qualifyObject(object.from)} RENAME TO ${quote(object.to)};`
      )
    } else if (object.kind === 'trigger') {
      statements.push(
        `ALTER TRIGGER ${quote(object.from)} ON ${newTable} RENAME TO ${quote(object.to)};`
      )
    } else {
      statements.push(
        `ALTER TABLE ${newTable} RENAME CONSTRAINT ${quote(object.from)} TO ${quote(object.to)};`
      )
    }
  }
  return { statements, kept }
}

/**
 * The statements that give what is named after a renamed column its new name,
 * so the schema afterwards is the one a fresh create writes. The engine keeps
 * the keys, indexes and references on the column, but under the old names.
 * They run after the column's own rename, and the table's, when it moved too.
 *
 * A name the declaration gives is the author's and stays.
 */
export function columnRenameStatements(options: {
  dialect: Dialect
  /** The table as it is called now, and as the database had it. */
  table: string
  oldTable: string
  renames: ColumnRename[]
  declaration: TablesDeclaration[string]
  existing: ExistingObjects
  quote: (name: string) => string
  qualify: (table: string) => string
  qualifyObject: (name: string) => string
}): TableRenameSql & { gone: Set<string> } {
  const { dialect, table, oldTable, declaration, existing, quote } = options
  const oldNames = new Map(options.renames.map(({ from, to }) => [to, from]))
  const statements: string[] = []
  const kept = new Set<string>()
  /** The names given up, which the additions may use again. */
  const gone = new Set<string>()
  const newTable = options.qualify(table)

  const oldName = (column: string) => oldNames.get(column) ?? column
  const named = (columns: readonly string[], suffix: string) => {
    const now = columns.map(snakeCase)
    return now.some((column) => oldNames.has(column))
      ? [
          {
            from: storedName(
              dialect,
              [oldTable, ...now.map(oldName), suffix].join('_')
            ),
            to: storedName(dialect, [table, ...now, suffix].join('_')),
          },
        ]
      : []
  }

  const columns = Object.entries(declaration.columns)
  const indexes = [
    ...columns.flatMap(([name, { index }]) =>
      index ? named([name], 'idx') : []
    ),
    ...(declaration.indexes ?? []).flatMap((index) =>
      index.name ? [] : named(index.columns, 'idx')
    ),
  ]
  // SQLite does not name these, or keeps the name where nothing reads it.
  const keys =
    dialect === 'sqlite'
      ? []
      : [
          ...columns.flatMap(([name, { unique }]) =>
            unique ? named([name], 'key') : []
          ),
          ...(declaration.unique ?? []).flatMap((group) =>
            'name' in group ? [] : named(group as readonly string[], 'key')
          ),
        ]
  let waiting = [...indexes, ...keys].filter(
    ({ from, to }) => from !== to && existing.indexes.has(from)
  )
  if (dialect === 'sqlite') {
    for (const { from } of waiting) {
      gone.add(from)
      statements.push(`DROP INDEX ${quote(from)};`)
    }
    waiting = []
  }
  // One index can take the name another is about to leave, so that one goes first.
  const free = (name: string) =>
    !kept.has(name) && (gone.has(name) || !existing.indexes.has(name))
  for (
    let next = waiting.find(({ to }) => free(to));
    next;
    next = waiting.find(({ to }) => free(to))
  ) {
    const { from, to } = next
    waiting = waiting.filter((object) => object.from !== from)
    gone.add(from)
    kept.add(to)
    // Renaming the index behind a key renames the key with it.
    statements.push(
      `ALTER INDEX ${options.qualifyObject(from)} RENAME TO ${quote(to)};`
    )
  }

  for (const [name, column] of columns) {
    if (column.references && dialect === 'postgres') {
      for (const { from, to } of named([name], 'fkey')) {
        statements.push(guardedConstraintRename(newTable, from, to, 'f', quote))
      }
    }
    if (column.onUpdate === undefined) continue
    // Dropped rather than renamed: on Postgres it names the column in a text
    // argument, which no rename reaches. The additions create the new one.
    const trigger = onUpdateTriggerName(oldTable, oldName(snakeCase(name)))
    if (!oldNames.has(snakeCase(name)) || !existing.triggers.has(trigger)) {
      continue
    }
    gone.add(trigger)
    statements.push(
      dialect === 'sqlite'
        ? `DROP TRIGGER ${quote(trigger)};`
        : `DROP TRIGGER ${quote(trigger)} ON ${newTable};`
    )
  }
  return { statements, kept, gone }
}
