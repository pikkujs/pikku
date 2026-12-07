/**
 * The two system fields every collection has: when a record was created and
 * when it was last updated.
 *
 * They are not opt-in. The CLI adds the columns to each table that backs a
 * collection, the generated create and update functions stamp them
 * (`collectionStamps`), and a caller never writes them.
 */

/** The system fields of a collection. */
export type CollectionTimestampKind = 'createdAt' | 'updatedAt'

/** The column that holds each, by the name the table gives it. */
export type CollectionTimestamps = Partial<
  Record<CollectionTimestampKind, string>
>

/**
 * The values a write stamps, keyed by column. A create sets both columns to
 * the same instant and an update sets the updated-at one. They are written as
 * ISO 8601 text in UTC, which every engine takes for a timestamp column.
 */
export const collectionStamps = <const Columns extends CollectionTimestamps>(
  columns: Columns,
  operation: 'create' | 'update',
  now: Date = new Date()
): { [Name in NonNullable<Columns[CollectionTimestampKind]>]: string } => {
  const stamp = now.toISOString()
  return Object.fromEntries(
    [...(operation === 'create' ? [columns.createdAt] : []), columns.updatedAt]
      .filter((column): column is string => column !== undefined)
      .map((column) => [column, stamp])
  ) as never
}
