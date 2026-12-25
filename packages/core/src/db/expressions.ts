import type {
  ColumnType,
  ColumnDeclaration,
  TableDeclaration,
} from './index.js'

type Scalar = number | string | boolean
type Operand = RowExpression | Scalar
type Arithmetic = 'add' | 'subtract' | 'multiply'
type Comparison = 'equal' | 'greaterThan' | 'atLeast' | 'atMost' | 'lessThan'

/** Plain data that an adapter can translate without evaluating user code. */
export type RowExpression<T = unknown> = { readonly resultType?: T } & (
  | { kind: 'column'; name: string }
  | { kind: Arithmetic | Comparison; left: Operand; right: Operand }
  | { kind: 'oneOf'; value: RowExpression; options: readonly Scalar[] }
  | { kind: 'and' | 'or'; terms: readonly RowCheck[] }
)
/** A condition on one row, built with the `op` a `check` or `checks` rule is given. */
export type RowCheck = RowExpression<boolean>
type Numeric = number | RowExpression<number>
const arithmetic =
  (kind: Arithmetic) =>
  (left: Numeric, right: Numeric): RowExpression<number> => ({
    kind,
    left,
    right,
  })
const comparison =
  (kind: Comparison) =>
  <T extends Scalar>(
    left: RowExpression<T>,
    right: NoInfer<T> | RowExpression<NoInfer<T>>
  ): RowCheck => ({ kind, left, right })
const operations = {
  add: arithmetic('add'),
  subtract: arithmetic('subtract'),
  multiply: arithmetic('multiply'),
  equal: comparison('equal'),
  greaterThan: comparison('greaterThan'),
  atLeast: comparison('atLeast'),
  atMost: comparison('atMost'),
  lessThan: comparison('lessThan'),
  oneOf: <T extends Scalar>(
    value: RowExpression<T>,
    options: readonly NoInfer<T>[]
  ): RowCheck => ({ kind: 'oneOf', value, options }),
  and: (...terms: RowCheck[]): RowCheck => ({ kind: 'and', terms }),
  or: (...terms: RowCheck[]): RowCheck => ({ kind: 'or', terms }),
}

type Shape = Record<string, unknown>
type Value<C> = unknown extends C
  ? unknown
  : C extends 'integer' | 'real' | 'double' | 'bigint'
    ? number
    : C extends 'boolean'
      ? boolean
      : C extends 'json' | undefined
        ? unknown
        : string
type Rule<S extends Shape, T> = (
  row: { [K in keyof S]: RowExpression<Value<S[K]>> },
  op: typeof operations
) => RowExpression<T>
type Fields = Omit<ColumnDeclaration, 'computed' | 'stored' | 'check' | 'type'>
type RequiredColumns = Record<
  string,
  | { declareOnly: true; columns: Record<string, unknown> }
  | {
      declareOnly?: false
      columns: Record<string, { type: ColumnType } | { references: string }>
    }
>
type Input<S extends Shape> = Omit<TableDeclaration, 'columns' | 'checks'> & {
  columns: {
    [C in keyof S]: {
      type?: S[C] & ColumnType
      check?: Rule<S, boolean>
    } & Fields &
      (
        | { computed?: never; stored?: never }
        | ({
            default?: never
            references?: never
            primaryKey?: never
            onUpdate?: never
          } & (
            | { computed: Rule<S, Value<S[C]>>; stored?: boolean }
            | { computed: true; stored?: never }
          ))
      )
  }
  checks?: Record<string, Rule<S, boolean>>
}

type Built<T> = T extends (...args: never[]) => infer R
  ? R
  : T extends object
    ? { [K in keyof T]: Built<T[K]> }
    : T

/**
 * Declares an app's tables: their columns, keys, indexes and row rules. Export
 * the result as `tables` from `db/tables.ts`; `pikku db generate` writes the
 * migration.
 *
 * @example snippet: tablesDeclaration
 */
// `S` is inferred from the sibling columns first, so expression callbacks are
// checked against the row.
export function defineTables<
  const S extends Record<string, Shape>,
  const T extends RequiredColumns,
>(tables: { [K in keyof S]: Input<S[K]> } & T): Built<T> {
  const result: Record<string, unknown> = {}
  for (const [name, table] of Object.entries(tables) as [
    string,
    Input<Shape>,
  ][]) {
    const row = Object.fromEntries(
      Object.keys(table.columns).map((key) => [
        key,
        { kind: 'column' as const, name: key },
      ])
    )
    const build = (rule: Rule<Shape, unknown>) => {
      const expression = rule(row, operations)
      if (!expression || typeof expression !== 'object')
        throw new Error(
          `Invalid row expression in '${name}'. Check the referenced column names.`
        )
      return expression
    }
    const columns = Object.fromEntries(
      Object.entries(table.columns).map(([key, column]) => {
        const { computed, check, ...rest } = column
        return [
          key,
          {
            ...rest,
            ...(computed !== undefined && {
              computed: computed === true ? true : build(computed),
            }),
            ...(check !== undefined && { check: build(check) }),
          },
        ]
      })
    )
    result[name] = {
      ...table,
      columns,
      ...(table.checks && {
        checks: Object.fromEntries(
          Object.entries(table.checks).map(([key, rule]) => [key, build(rule)])
        ),
      }),
    }
  }
  return result as Built<T>
}
