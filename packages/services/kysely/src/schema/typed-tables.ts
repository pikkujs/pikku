import type {
  ColumnDeclaration,
  TableDeclaration,
  RowExpression,
  RowCheck,
} from '@pikku/core/db'

/** A table not migrated yet is unknown to the generated types, so its rules are untyped. */
type Known<DB, Name extends string> = Name extends keyof DB
  ? DB
  : Record<Name, any>

type Column<
  DB,
  Name extends keyof DB,
  C = ColumnDeclaration,
> = C extends ColumnDeclaration
  ? Omit<C, 'computed' | 'check'> & {
      check?: RowCheck<DB, Name>
    } & (C extends { computed: RowExpression }
        ? { computed: RowExpression<DB, Name> }
        : { computed?: never })
  : never

type Table<DB, Name extends string, Columns extends string> = Omit<
  TableDeclaration,
  'columns' | 'checks'
> & {
  columns: {
    [C in Columns]: Column<Known<DB, Name>, Name & keyof Known<DB, Name>>
  }
  checks?: Record<
    string,
    RowCheck<Known<DB, Name>, Name & keyof Known<DB, Name>>
  >
}

/** `defineTablesFor<DB>()({ ... })`, typed from the generated database types. */
export const defineTablesFor =
  <DB>() =>
  <Names extends string, const T>(
    tables: { [Name in Names]: Table<DB, Name, string> } & T
  ) =>
    tables as T
