import { sql, type RawBuilder } from 'kysely'
import type { RowExpression } from '@pikku/core/db'

const operators = {
  add: '+',
  subtract: '-',
  multiply: '*',
  equal: '=',
  greaterThan: '>',
  atLeast: '>=',
  lessThan: '<',
  atMost: '<=',
}

/** Compile only known operations. Add-on declarations can arrive as untyped JSON. */
export function compileRowExpression<T>(rule: RowExpression<T>) {
  const columns = new Set<string>()
  const literal = (value: unknown) => {
    if (
      typeof value !== 'string' &&
      typeof value !== 'boolean' &&
      !Number.isFinite(value)
    )
      throw new Error(
        'Expected a string, boolean or finite number in a row expression.'
      )
    return sql.lit(value)
  }
  const compile = (
    node: RowExpression | string | number | boolean
  ): RawBuilder<unknown> => {
    if (typeof node !== 'object' || node === null) return literal(node)
    switch (node.kind) {
      case 'column':
        if (typeof node.name !== 'string' || !node.name)
          throw new Error('Invalid column in row expression.')
        columns.add(node.name)
        return sql.ref(node.name)
      case 'oneOf':
        if (!Array.isArray(node.options) || !node.options.length)
          throw new Error('oneOf needs a nonempty list.')
        return sql`(${compile(node.value)} in (${sql.join(node.options.map(literal))}))`
      case 'and':
      case 'or':
        if (!Array.isArray(node.terms) || !node.terms.length)
          throw new Error('A logical expression needs a predicate.')
        return sql`(${sql.join(node.terms.map(compile), node.kind === 'and' ? sql` and ` : sql` or `)})`
      default:
        if (
          typeof node.kind !== 'string' ||
          !Object.hasOwn(operators, node.kind)
        )
          throw new Error('Unknown row expression operation.')
        return sql`(${compile(node.left)} ${sql.raw(operators[node.kind])} ${compile(node.right)})`
    }
  }
  return { expression: sql<T>`${compile(rule)}`, columns: [...columns] }
}
