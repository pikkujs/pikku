/**
 * The build side of the two system fields every collection has: when a record
 * was created and when it was last updated.
 *
 * They are not opt-in. The CLI adds the columns to each table that backs a
 * collection (`withCollectionTimestamps`), and the generated create and update
 * functions stamp them inline with the column names known here.
 * A table that already declares one under any casing (`createdAt`,
 * `created_at`, `CreatedAt`) keeps it: it is reused, not duplicated.
 */
import type {
  CollectionTimestampKind,
  CollectionTimestamps,
} from '@pikku/core/collections'
import type { ColumnDeclaration, TablesDeclaration } from '@pikku/core/db'

/** What a screen calls each system field. */
export const collectionTimestampLabels: Record<
  CollectionTimestampKind,
  string
> = {
  createdAt: 'Created date',
  updatedAt: 'Updated date',
}

export const collectionTimestampKinds: readonly CollectionTimestampKind[] = [
  'createdAt',
  'updatedAt',
]

/**
 * The current time as ISO 8601 text in UTC, the way SQLite spells it. Used where
 * a SQLite column takes the time by default, so every stored date sorts as text.
 */
export const SQLITE_ISO_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"

/**
 * What SQLite gets as the default of a date column added to a table that
 * exists, since it refuses a non-constant default there: the time of the
 * migration as a literal, in the form the writes stamp.
 */
export const sqliteBackfillDefault = (now: Date = new Date()): string =>
  `'${now.toISOString()}'`

/** Whether a default is one `sqliteBackfillDefault` wrote. */
export const isSqliteBackfillDefault = (value: string): boolean =>
  /^'\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{3}Z)?'$/.test(value.trim())

/** Whether a default is `SQLITE_ISO_NOW`, however SQLite reports its spelling. */
export const isSqliteIsoNow = (value: string): boolean => {
  // Only the function name and 'now' are case-insensitive: %m and %M, %f and %F differ.
  const spell = (text: string) =>
    text
      .replace(/[\s()]/g, '')
      .replace(/^strftime/i, 'strftime')
      .replace(/,'now'$/i, ",'now'")
  return spell(value) === spell(SQLITE_ISO_NOW)
}

/** `createdAt`, `created_at` and `CreatedAt` are one name. */
const squash = (name: string) => name.replaceAll('_', '').toLowerCase()

/**
 * Which system field a column is, in whatever casing the table spells it
 * (`createdAt`, `created_at` and `CreatedAt` are all the created date). This is
 * the one place a date column is recognised.
 */
export const collectionTimestampKind = (
  column: string
): CollectionTimestampKind | undefined =>
  collectionTimestampKinds.find((kind) => squash(kind) === squash(column))

/** `2026-01-01T00:00:00.000Z` */
const ISO_LENGTH = 24

/**
 * Whether a declared column can hold a stamped date: a timestamp, or text long
 * enough for an ISO 8601 instant. Text is judged by its declared length (the
 * `string(n)` type, or `maxLength`, whichever is shorter), so a short text
 * column is not a date column. Pass the whole declaration, or anything with
 * the column's `type` and `maxLength`.
 */
export const holdsCollectionTimestamp = (column: {
  type?: string
  maxLength?: number
}): boolean => {
  const { type } = column
  if (type === undefined) return false
  if (type === 'timestamp' || type === 'timestamptz') return true
  const sized = /^string\((\d+)\)$/.exec(type)
  if (type !== 'text' && sized === null) return false
  const length = Math.min(
    sized ? Number(sized[1]) : Infinity,
    column.maxLength ?? Infinity
  )
  return length >= ISO_LENGTH
}

/**
 * The columns that already are the created-at and updated-at of a table, in
 * whatever casing it spells them. The canonical camelCase spelling wins over
 * another one when a table somehow has both.
 */
export const findCollectionTimestamps = (
  columns: Iterable<string>
): CollectionTimestamps => {
  const names = [...columns]
  const found: CollectionTimestamps = {}
  for (const kind of collectionTimestampKinds) {
    found[kind] =
      names.find((name) => name === kind) ??
      names.find((name) => squash(name) === squash(kind))
  }
  return Object.fromEntries(
    Object.entries(found).filter(([, name]) => name !== undefined)
  ) as CollectionTimestamps
}

const timestampColumn = (
  kind: CollectionTimestampKind,
  dialect?: string
): ColumnDeclaration => ({
  type: 'timestamp',
  required: true,
  // Rows that exist when the column is added take the time of the migration.
  // SQLite's own `CURRENT_TIMESTAMP` is `YYYY-MM-DD HH:MM:SS`, which does not
  // sort with the ISO text the collections functions write, so there the
  // default and the update rule produce ISO text too.
  default:
    dialect === 'sqlite' ? { sql: { sqlite: SQLITE_ISO_NOW } } : { now: true },
  ...(kind === 'updatedAt'
    ? {
        onUpdate:
          dialect === 'sqlite'
            ? { sql: { sqlite: SQLITE_ISO_NOW } }
            : { now: true as const },
      }
    : {}),
  description:
    kind === 'createdAt'
      ? 'When the record was created. Set by its collection.'
      : 'When the record was last changed. Set by its collection.',
})

/**
 * The tables with a created-at and an updated-at column on every one that
 * backs a collection, and nothing else changed. A column the table already has
 * is left as declared, except that on SQLite a `{ now: true }` default or
 * update rule becomes the ISO one. Tables whose name is not in `collections`, and
 * any the caller leaves out (a `declareOnly` table is created by migrations
 * nothing here can add to), come back as they were.
 */
export const withCollectionTimestamps = <Tables extends TablesDeclaration>(
  tables: Tables,
  collections: Iterable<string>,
  options: { dialect?: string } = {}
): Tables => {
  const backing = new Set(collections)
  return Object.fromEntries(
    Object.entries(tables).map(([name, table]) => {
      if (!backing.has(name) || table.declareOnly === true) return [name, table]
      const present = findCollectionTimestamps(Object.keys(table.columns))
      for (const kind of collectionTimestampKinds) {
        const column = present[kind]
        if (column === undefined) continue
        const declared = table.columns[column] as ColumnDeclaration
        if (!holdsCollectionTimestamp(declared)) {
          throw new Error(
            `${name}.${column} is the ${collectionTimestampLabels[kind].toLowerCase()} of the collection over '${name}', so it must be a timestamp column ` +
              `(it is ${declared.type ?? 'a reference'}${declared.maxLength !== undefined ? `, at most ${declared.maxLength} characters` : ''}). Rename it, or change its type.`
          )
        }
      }
      // A column the table already had with SQLite's own `CURRENT_TIMESTAMP`
      // stores `YYYY-MM-DD HH:MM:SS`; there it takes the ISO default too, so
      // rows it fills sort with the ones the collection writes. Rows already
      // stored keep their format, and the readers accept both.
      const reused: Record<string, ColumnDeclaration> = {}
      if (options.dialect === 'sqlite') {
        for (const kind of collectionTimestampKinds) {
          const column = present[kind]
          if (column === undefined) continue
          const declared = table.columns[column] as ColumnDeclaration
          if (declared.computed) continue
          const isNow = (value: unknown) =>
            typeof value === 'object' &&
            value !== null &&
            (value as { now?: unknown }).now === true
          const rewritten: ColumnDeclaration = {
            ...declared,
            ...(isNow(declared.default)
              ? { default: { sql: { sqlite: SQLITE_ISO_NOW } } }
              : {}),
            ...(isNow(declared.onUpdate)
              ? { onUpdate: { sql: { sqlite: SQLITE_ISO_NOW } } }
              : {}),
          }
          if (
            rewritten.default !== declared.default ||
            rewritten.onUpdate !== declared.onUpdate
          ) {
            reused[column] = rewritten
          }
        }
      }
      const added = Object.fromEntries(
        collectionTimestampKinds
          .filter((kind) => !present[kind])
          .map((kind) => [kind, timestampColumn(kind, options.dialect)])
      )
      return Object.keys(added).length === 0 && Object.keys(reused).length === 0
        ? [name, table]
        : [
            name,
            { ...table, columns: { ...table.columns, ...reused, ...added } },
          ]
    })
  ) as Tables
}
