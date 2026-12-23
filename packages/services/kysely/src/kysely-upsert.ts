/** In an upsert's update set: take the value the insert proposed for this column. */
export const INSERTED = Symbol('inserted')

/** Insert, leaving an existing row alone when `conflictColumns` already match one. */
export const insertOrIgnore = (query: any, conflictColumns?: string[]): any =>
  query.onConflict((oc: any) =>
    conflictColumns ? oc.columns(conflictColumns).doNothing() : oc.doNothing()
  )

/**
 * Insert, or update the row `conflictColumns` match.
 *
 * `set` maps column to the new value, or to `INSERTED` for "whatever this
 * insert carried" (`excluded.col`).
 */
export const upsert = (
  query: any,
  conflictColumns: string[],
  set: Record<string, unknown>
): any =>
  query.onConflict((oc: any) =>
    oc
      .columns(conflictColumns)
      .doUpdateSet((eb: any) =>
        Object.fromEntries(
          Object.entries(set).map(([column, value]) => [
            column,
            value === INSERTED ? eb.ref(`excluded.${column}`) : value,
          ])
        )
      )
  )

/**
 * A moment as a `timestamp` column's parameter: an ISO 8601 string, which
 * postgres accepts and sqlite stores as written.
 */
export const timestampParam = (at: Date = new Date()): Date =>
  at.toISOString() as unknown as Date
