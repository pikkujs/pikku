import type { ColumnDeclaration, TableDeclaration } from '@pikku/core/db'
import type { RowExpression } from './computed.js'

/** A table not migrated yet is unknown to the generated types, so its rules are untyped. */
type Known<DB, Name extends string> = Name extends keyof DB
  ? DB
  : Record<Name, any>

type Column<DB, Name extends keyof DB> =
  | (ColumnDeclaration & {
      computed?: undefined
      check?: RowExpression<DB, Name>
    })
  | {
      type: Extract<ColumnDeclaration, { type: unknown }>['type']
      computed: RowExpression<DB, Name>
      /** Saved on disk, or computed on read. Defaults to virtual on SQLite and stored elsewhere. */
      stored?: boolean
      check?: RowExpression<DB, Name>
      required?: boolean
      unique?: boolean
      index?: boolean
      description?: string
      default?: never
      onUpdate?: never
      references?: never
    }

type Table<DB, Name extends string, Columns extends string> = Omit<
  TableDeclaration,
  'columns'
> & {
  columns: {
    [C in Columns]: Column<Known<DB, Name>, Name & keyof Known<DB, Name>>
  }
  checks?: Record<
    string,
    RowExpression<Known<DB, Name>, Name & keyof Known<DB, Name>>
  >
}

/** Spike: `defineTablesFor<DB>()({ ... })`, typed from the generated database types. */
export const defineTablesFor =
  <DB>() =>
  <Names extends string, const T>(
    tables: { [Name in Names]: Table<DB, Name, string> } & T
  ) =>
    tables as T
