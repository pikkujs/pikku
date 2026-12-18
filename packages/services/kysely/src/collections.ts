import { sql } from 'kysely'
import type {
  Expression,
  ExpressionBuilder,
  SelectQueryBuilder,
  SqlBool,
} from 'kysely'
import {
  collectionLikeText,
  type CollectionFilterColumn,
  type CollectionFilterCondition,
  type CollectionFilterTree,
  type CollectionSortSpec,
} from '@pikku/core/collections'

/** What the SQL here needs of a Kysely instance: which engine it talks to. */
export interface CollectionDatabase {
  getExecutor(): { adapter: unknown }
}

// The app and this package can resolve different copies of Kysely.
function dialect(db: CollectionDatabase) {
  const adapter = db.getExecutor().adapter as {
    supportsReturning?: boolean
    supportsTransactionalDdl?: boolean
  }
  if (adapter.supportsReturning === false) return 'mysql'
  if (adapter.supportsReturning === true)
    return adapter.supportsTransactionalDdl ? 'postgres' : 'sqlite'
  return 'unknown'
}

/**
 * The type a value is cast to as text. MySQL takes `CHAR` and rejects `TEXT`;
 * Postgres reads `CHAR` as one character, so every other engine keeps `TEXT`.
 */
const textType = (db: CollectionDatabase) =>
  sql.raw(dialect(db) === 'mysql' ? 'char' : 'text')

const STAMP = (value: ReturnType<typeof sql.ref> | ReturnType<typeof sql>) =>
  sql`strftime('%Y-%m-%dT%H:%M:%fZ', ${value})`

/**
 * A column as a filter or a sort compares it. SQLite holds a time as text, and
 * a column's default writes it in another form than a collection write does, so
 * both are compared in the form of a collection write there. Other engines
 * compare times as times.
 */
const collectionComparable = (
  db: CollectionDatabase,
  column: string,
  columns: Record<string, CollectionFilterColumn>
) =>
  columns[column]?.kind === 'datetime' && dialect(db) === 'sqlite'
    ? STAMP(sql.ref(column))
    : sql.ref(column)

const COLLECTION_SQL_OPERATORS = {
  equals: '=',
  in: 'in',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
} as const

type Condition = Expression<SqlBool>

/**
 * One condition as SQL. A comparison that leaves out a missing value in SQL
 * (`<>`, `not in`) keeps it here: not 'draft' includes an entry with no status.
 * Every value is bound; only the fixed fragments below are SQL text.
 */
const collectionCondition = (
  eb: ExpressionBuilder<any, any>,
  db: CollectionDatabase,
  { column, operator, value }: CollectionFilterCondition,
  columns: Record<string, CollectionFilterColumn>
): Condition => {
  // SQLite drivers bind booleans as integers or reject them altogether.
  if (dialect(db) === 'sqlite' && columns[column]?.kind === 'boolean') {
    const bind = (v: unknown) => (typeof v === 'boolean' ? Number(v) : v)
    value = Array.isArray(value) ? value.map(bind) : bind(value)
  }
  const compared = collectionComparable(db, column, columns)
  const raw = sql.ref(column)
  const empty =
    columns[column]?.kind === 'string'
      ? sql<boolean>`(${raw} is null or cast(${raw} as ${textType(db)}) = '')`
      : sql<boolean>`${raw} is null`
  const like = (pattern: string) =>
    sql<boolean>`lower(cast(${raw} as ${textType(db)})) like lower(${pattern}) escape '!'`
  switch (operator) {
    case 'notIn':
      return eb.or([
        eb.not(eb(compared, 'in', value as unknown[])),
        eb(raw, 'is', null),
      ])
    case 'not':
      return eb.or([eb(compared, '<>', value), eb(raw, 'is', null)])
    case 'between': {
      const [low, high] = value as [unknown, unknown]
      return eb.between(compared, low, high)
    }
    case 'contains':
      return like(`%${collectionLikeText(value as string)}%`)
    case 'startsWith':
      return like(`${collectionLikeText(value as string)}%`)
    case 'isEmpty':
      return value ? empty : eb.not(empty)
    default:
      return eb(compared, COLLECTION_SQL_OPERATORS[operator], value)
  }
}

const collectionNode = (
  eb: ExpressionBuilder<any, any>,
  db: CollectionDatabase,
  node: CollectionFilterTree,
  columns: Record<string, CollectionFilterColumn>
): Condition => {
  if ('and' in node) {
    return eb.and(
      node.and.map((child) => collectionNode(eb, db, child, columns))
    )
  }
  if ('or' in node) {
    return eb.or(node.or.map((child) => collectionNode(eb, db, child, columns)))
  }
  if ('not' in node) {
    // A comparison with a missing value is neither true nor false, and not of
    // that is neither: a row whose column is empty is not what the child
    // matched, so it counts as no match, and `not` brings it back.
    return eb.not(
      eb.fn.coalesce(collectionNode(eb, db, node.not, columns), sql.lit(false))
    )
  }
  return collectionCondition(eb, db, node, columns)
}

/** A query narrowed to the rows a filter tree matches; the query itself when there is no filter. */
export const collectionWhere = <
  Query extends SelectQueryBuilder<any, any, any>,
>(
  query: Query,
  db: CollectionDatabase,
  filter: CollectionFilterTree | undefined,
  columns: Record<string, CollectionFilterColumn>
): Query =>
  filter === undefined
    ? query
    : (query.where((eb) => collectionNode(eb, db, filter, columns)) as Query)

const DIGITS = '0123456789'.split('')
const NO_DIGIT = 1000000000
/** How many characters of a text a sort looks at. */
const SORT_PREFIX = 200
// The position of the first digit of a text, which is a large number when it has none.
const firstDigit = (rest: string) =>
  `min(${DIGITS.map((d) => `coalesce(nullif(instr(${rest}, '${d}'), 0), ${NO_DIGIT})`).join(', ')})`

/**
 * A text as a key that sorts in a person's order: lower case, and a number
 * inside it as a number ("Lesson 2" before "Lesson 10"). SQLite has no
 * collation to ask for, so the key is built by a recursive query that pads each
 * run of digits to 20 places; Postgres builds it from a regular expression, so
 * it needs no ICU collation; any other engine compares length, then text.
 */
const collectionNaturalKeys = (
  db: CollectionDatabase,
  column: ReturnType<typeof sql>
) => {
  // A long text orders by its first characters, so a long body full of digits
  // does not make the key of every row expensive.
  const text = sql`substr(cast(${column} as ${textType(db)}), 1, ${sql.raw(String(SORT_PREFIX))})`
  if (dialect(db) === 'sqlite') {
    const at = firstDigit('"rest"')
    const run = `(length(substr("rest", ${at})) - length(ltrim(substr("rest", ${at}), '${DIGITS.join('')}')))`
    return [
      sql<string>`(with recursive "collectionNatural"("rest", "key") as (
        select lower(cast(${text} as ${textType(db)})), ''
        union all
        select
          case when ${sql.raw(at)} = ${sql.raw(String(NO_DIGIT))} then '' else substr("rest", ${sql.raw(at)} + ${sql.raw(run)}) end,
          "key" || case when ${sql.raw(at)} = ${sql.raw(String(NO_DIGIT))} then "rest"
            else substr("rest", 1, ${sql.raw(at)} - 1) || substr('00000000000000000000', 1, max(0, 20 - ${sql.raw(run)})) || substr("rest", ${sql.raw(at)}, ${sql.raw(run)}) end
        from "collectionNatural" where "rest" <> ''
      ) select "key" from "collectionNatural" where "rest" = '')`,
    ]
  }
  if (dialect(db) === 'postgres') {
    return [
      sql<string>`(select coalesce(string_agg(case when "m"[1] is not null then lpad("m"[1], 20, '0') else "m"[2] end, '' order by "n"), '') from regexp_matches(lower(cast(${text} as ${textType(db)})), '(\\d+)|(\\D+)', 'g') with ordinality as "t"("m", "n"))`,
    ]
  }
  return [
    sql<number>`length(${text})`,
    sql<string>`lower(cast(${text} as ${textType(db)}))`,
  ]
}

/**
 * Sort a query by a column. Text sorts in a person's order, a number or a time
 * by its value, a relation by the title of the record it links. A missing value
 * comes last either way, and rows that sort alike keep the order of the caller's
 * next key.
 */
export const collectionSort = <Query extends SelectQueryBuilder<any, any, any>>(
  query: Query,
  db: CollectionDatabase,
  table: string,
  column: string,
  direction: 'asc' | 'desc',
  spec: CollectionSortSpec
): Query => {
  const { via } = spec
  const kind = via ? via.kind : spec.kind
  const own = sql.ref(`${table}.${column}`)
  // The alias is an identifier, which a camel-casing plugin leaves as it is;
  // the title and key are references, which it maps like any column.
  const source = via
    ? sql`(select ${sql.ref(`sort_target.${via.title}`)} from ${sql.table(via.table)} as ${sql.id('sort_target')} where ${sql.ref(`sort_target.${via.key}`)} = ${own})`
    : own
  const value =
    kind === 'datetime' && dialect(db) === 'sqlite' ? STAMP(source) : source
  const keys = kind === 'string' ? collectionNaturalKeys(db, source) : [value]
  let sorted = (query as SelectQueryBuilder<any, any, any>).orderBy(
    sql`${source} is null`,
    'asc'
  )
  for (const key of keys) sorted = sorted.orderBy(key, direction)
  return sorted as Query
}
