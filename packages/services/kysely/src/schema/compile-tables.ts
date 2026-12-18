import { createHash } from 'node:crypto'
import {
  CamelCasePlugin,
  sql,
  type CreateTableBuilder,
  type Kysely,
  type SqlBool,
} from 'kysely'
import { compileRowExpression } from './computed.js'
import type {
  RowExpression,
  ColumnOnUpdate,
  ColumnType,
  DbEngine,
  DeclareOnlyColumnDeclaration,
  EngineSql,
  NamedConstraint,
  TableDeclaration,
  TablesDeclaration,
} from '@pikku/core/db'
import {
  engineSqlProblems,
  logicalExpression,
  logicalProblems,
  logicalText,
  sqlFor,
} from './logical-sql.js'
import type {
  ForeignKeyTarget,
  RequiredTypes,
  SchemaContext,
  SchemaRequirement,
  SchemaStatement,
  SchemaStatementFactory,
} from './pikku-schema.types.js'

type DataTypeExpression = Parameters<
  CreateTableBuilder<any, any>['addColumn']
>[1]

const SIMPLE_TYPES = new Set<string>([
  'id',
  'key',
  'text',
  'integer',
  'bigint',
  'real',
  'boolean',
  'timestamp',
  'timestamptz',
  'uuid',
  'json',
])
const BOUNDED_STRING = /^string\((\d+)\)$/
const NUMERIC_TYPES = new Set<string>(['integer', 'bigint', 'real'])
const TEXT_TYPES = new Set<string>(['id', 'key', 'text'])

/** Exposes the conversion `CamelCasePlugin` applies, so names match it exactly (`apiURL` is `api_url`). */
class PhysicalNames extends CamelCasePlugin {
  physical(name: string): string {
    return this.snakeCase(name)
  }
}
const physicalNames = new PhysicalNames()

/** The physical name `CamelCasePlugin` gives a logical one. */
const snake = (name: string) => physicalNames.physical(name)

/**
 * Whether `db` compiles for postgres. Placeholders are the tell: `$1` there,
 * `?` on sqlite and MySQL.
 */
export const isPostgres = (db: Kysely<any>): boolean =>
  db
    .selectFrom('pikkuDialectProbe')
    .selectAll()
    .where('probe', '=', 1)
    .compile()
    .sql.includes('$1')

/** A table constraint's columns and, when it keeps an existing one, its name. */
const constraint = (
  declared: readonly string[] | NamedConstraint
): { columns: readonly string[]; name?: string } =>
  'columns' in declared ? declared : { columns: declared }

const splitTarget = (target: string, where: string): [string, string] => {
  const parts = target.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(
      `${where} references '${target}', which is not a 'table.column' target.`
    )
  }
  return parts as [string, string]
}

/** What a column's type resolves to: one of ours, or one read off a foreign column. */
type ResolvedType =
  | { kind: 'declared'; type: ColumnType }
  | { kind: 'foreign'; table: string; column: string }

const resolveType = (
  tables: TablesDeclaration,
  table: string,
  column: string,
  seen: string[] = []
): ResolvedType => {
  const here = `${table}.${column}`
  const declaration = tables[table]?.columns[column]
  if (!declaration) {
    throw new Error(
      `'${seen.at(-1)}' references '${here}', which is not declared.`
    )
  }
  if (declaration.type) return { kind: 'declared', type: declaration.type }
  if (!declaration.references) {
    return { kind: 'foreign', table, column }
  }
  if (seen.includes(here)) {
    throw new Error(
      `'${here}' takes its type from a reference that leads back to itself: ${[...seen, here].join(' -> ')}. Give one of them a type.`
    )
  }
  const [targetTable, targetColumn] = splitTarget(declaration.references, here)
  if (!tables[targetTable]) {
    return { kind: 'foreign', table: targetTable, column: targetColumn }
  }
  return resolveType(tables, targetTable, targetColumn, [...seen, here])
}

/** Columns that take part in a key, which MySQL needs a bounded type for. */
const keyedColumns = (
  tables: TablesDeclaration,
  table: string
): Set<string> => {
  const declaration = tables[table]!
  const keyed = new Set<string>([
    ...(declaration.primaryKey
      ? constraint(declaration.primaryKey).columns
      : []),
    ...(declaration.unique ?? []).flatMap((group) => constraint(group).columns),
    ...(declaration.indexes ?? []).flatMap((index) => index.columns),
  ])
  for (const [name, column] of Object.entries(declaration.columns)) {
    if (
      column.primaryKey ||
      column.unique ||
      column.index ||
      column.references
    ) {
      keyed.add(name)
    }
  }
  for (const other of Object.values(tables)) {
    for (const column of Object.values(other.columns)) {
      if (!column.references) continue
      const [targetTable, targetColumn] = column.references.split('.')
      if (targetTable === table && targetColumn) keyed.add(targetColumn)
    }
  }
  return keyed
}

const dataType = (
  type: ColumnType,
  keyed: boolean,
  ctx: SchemaContext,
  postgres: boolean
): DataTypeExpression => {
  const bounded = BOUNDED_STRING.exec(type)
  if (bounded) return sql.raw(`varchar(${bounded[1]})`)
  switch (type) {
    case 'id':
    case 'key':
      return ctx.key
    case 'text':
      return keyed ? ctx.key : ctx.text
    case 'timestamptz':
      return postgres ? 'timestamptz' : 'timestamp'
    case 'uuid':
      return postgres ? 'uuid' : ctx.mysql ? sql.raw('char(36)') : 'text'
    case 'json':
      return postgres ? 'jsonb' : ctx.mysql ? 'json' : 'text'
    default:
      return type as 'integer' | 'bigint' | 'real' | 'boolean' | 'timestamp'
  }
}

const defaultValue = (
  column: DeclareOnlyColumnDeclaration,
  engine: DbEngine,
  ctx: SchemaContext,
  where: string
) => {
  const value = logicalExpression(column.default!, engine, `${where} default`)
  return typeof value === 'string' ? ctx.defaultText(value) : value
}

/** Which engine a bound database is, which is what `default` and `onUpdate` are written for. */
const engineOf = (db: Kysely<any>, ctx: SchemaContext): DbEngine =>
  isPostgres(db) ? 'postgres' : ctx.mysql ? 'mysql' : 'sqlite'

/** The kind of a `CHECK` a column constraint compiles to, which names it. */
export type CheckKind =
  'enum' | 'min' | 'max' | 'minlength' | 'maxlength' | 'custom' | 'rule'

/** Postgres keeps 63 bytes of an identifier and MySQL 64 characters. */
const MAX_NAME_BYTES = 63

/**
 * The deterministic name of a column's check, so a later diff finds it again:
 * `<table>_<column>_<hash>_<kind>_check`, where `<hash>` is eight hex digits of
 * a hash of the table and column taken as a pair.
 *
 * The hash is what keeps names apart. MySQL keeps check names schema-wide, and
 * joining names with `_` is ambiguous (`sales_line.qty` and `sales.line_qty`
 * both read `sales_line_qty`), so the pair itself is hashed, with a separator
 * neither name can hold. When the readable part is too long for the engine it is
 * cut instead, which also keeps `_min_check` and `_max_check` from colliding.
 * The name always ends in `_<kind>_check`, which is how a removed bound is
 * recognised as generated.
 *
 * This scheme has not shipped, so there are no deployed names of an older form
 * to carry. A check a person named by hand is never read as generated.
 */
export const checkName = (
  table: string,
  column: string,
  kind: CheckKind
): string => {
  const [t, c] = [snake(table), snake(column)]
  const hash = createHash('sha1').update(`${t}\0${c}`).digest('hex').slice(0, 8)
  const tail = `_${hash}_${kind}_check`
  // Cut by code point, never through a surrogate pair, so the name stays valid
  // text whatever the table and column are called.
  const head = [...`${t}_${c}`]
  while (
    head.length > 0 &&
    Buffer.byteLength(head.join('')) + Buffer.byteLength(tail) > MAX_NAME_BYTES
  ) {
    head.pop()
  }
  return `${head.join('')}${tail}`
}

/**
 * The `CHECK`s a column's constraints compile to on postgres and MySQL, as the SQL each one tests.
 *
 * The value is quoted by the engine's own rules (`sql.lit`), because DDL cannot
 * take bound parameters. `pattern` is not here: it never reaches SQL.
 */
const columnChecks = (
  table: string,
  name: string,
  column: DeclareOnlyColumnDeclaration
): { name: string; test: ReturnType<typeof sql> }[] => {
  const col = sql.id(name)
  const length = sql`char_length(${col})`
  const checks: { name: string; test: ReturnType<typeof sql> }[] = []
  const add = (kind: CheckKind, test: ReturnType<typeof sql>) =>
    checks.push({ name: checkName(table, name, kind), test })
  if (column.enum) {
    add(
      'enum',
      sql`${col} in (${sql.join(column.enum.map((v) => sql.lit(v)))})`
    )
  }
  if (column.min !== undefined)
    add('min', sql`${col} >= ${sql.lit(column.min)}`)
  if (column.max !== undefined)
    add('max', sql`${col} <= ${sql.lit(column.max)}`)
  if (column.minLength !== undefined) {
    add('minlength', sql`${length} >= ${sql.lit(column.minLength)}`)
  }
  if (column.maxLength !== undefined) {
    add('maxlength', sql`${length} <= ${sql.lit(column.maxLength)}`)
  }
  return checks
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

/** What is wrong with a column's constraints, if anything. */
const constraintProblems = (
  tables: TablesDeclaration,
  table: string,
  name: string,
  column: DeclareOnlyColumnDeclaration
): string[] => {
  const here = `${table}.${name}`
  const problems: string[] = []
  const { enum: values, min, max, minLength, maxLength, pattern } = column
  const has = (value: unknown) => value !== undefined

  const resolved = resolveType(tables, table, name)
  // A column typed by a table outside the declaration has no type to judge yet.
  const type = resolved.kind === 'declared' ? resolved.type : undefined
  const numeric = type === undefined || NUMERIC_TYPES.has(type)
  const text =
    type === undefined || TEXT_TYPES.has(type) || BOUNDED_STRING.test(type)

  if ((has(min) || has(max)) && !numeric) {
    problems.push(
      `'${here}' is ${type}, so it cannot have a min or max. They are for integer, bigint and real columns.`
    )
  }
  for (const [field, value] of [
    ['min', min],
    ['max', max],
  ] as const) {
    if (has(value) && !(typeof value === 'number' && Number.isFinite(value))) {
      problems.push(`'${here}' ${field} must be a finite number.`)
    }
  }
  if (typeof min === 'number' && typeof max === 'number' && min > max) {
    problems.push(`'${here}' has a min (${min}) above its max (${max}).`)
  }

  if (
    (has(values) || has(minLength) || has(maxLength) || has(pattern)) &&
    !text
  ) {
    problems.push(
      `'${here}' is ${type}, so it cannot have an enum, minLength, maxLength or pattern. They are for text columns.`
    )
  }
  for (const [field, value] of [
    ['minLength', minLength],
    ['maxLength', maxLength],
  ] as const) {
    if (has(value) && !isCount(value)) {
      problems.push(`'${here}' ${field} must be a whole number, 0 or more.`)
    }
  }
  if (isCount(minLength) && isCount(maxLength) && minLength > maxLength) {
    problems.push(
      `'${here}' has a minLength (${minLength}) above its maxLength (${maxLength}).`
    )
  }
  const bounded = type ? BOUNDED_STRING.exec(type) : null
  if (bounded && isCount(maxLength) && maxLength > Number(bounded[1])) {
    problems.push(
      `'${here}' is ${type}, so a maxLength of ${maxLength} could never be reached. Lower it or widen the type.`
    )
  }
  if (has(values)) {
    if (
      !Array.isArray(values) ||
      values.length === 0 ||
      values.some((v) => typeof v !== 'string')
    ) {
      problems.push(`'${here}' enum must be a non-empty list of strings.`)
    } else {
      if (new Set(values).size !== values.length) {
        problems.push(`'${here}' enum lists a value more than once.`)
      }
      if (
        typeof column.default === 'string' &&
        !values.includes(column.default)
      ) {
        problems.push(
          `'${here}' defaults to '${column.default}', which is not in its enum.`
        )
      }
    }
  }
  if (has(values) && has(pattern)) {
    problems.push(
      `'${here}' has both an enum and a pattern. A pattern adds nothing to a fixed list of values, and the generated validator cannot carry both; drop the pattern, or the enum.`
    )
  }
  // A default the column's own bounds would reject is a table that cannot take
  // its own default row.
  if (typeof column.default === 'number') {
    if (typeof min === 'number' && column.default < min) {
      problems.push(
        `'${here}' defaults to ${column.default}, which is below its min (${min}).`
      )
    }
    if (typeof max === 'number' && column.default > max) {
      problems.push(
        `'${here}' defaults to ${column.default}, which is above its max (${max}).`
      )
    }
  }
  if (typeof column.default === 'string') {
    const length = [...column.default].length
    if (isCount(minLength) && length < minLength) {
      problems.push(
        `'${here}' defaults to '${column.default}', which is shorter than its minLength (${minLength}).`
      )
    }
    if (isCount(maxLength) && length > maxLength) {
      problems.push(
        `'${here}' defaults to '${column.default}', which is longer than its maxLength (${maxLength}).`
      )
    }
  }
  if (has(pattern)) {
    try {
      new RegExp(pattern!)
    } catch {
      problems.push(
        `'${here}' pattern '${pattern}' is not a valid regular expression.`
      )
    }
  }
  return problems
}

const TIMESTAMP_TYPES = new Set<string>(['timestamp', 'timestamptz'])

/** What is wrong with a column's `default` and `onUpdate`, whatever engine they compile for. */
const logicalColumnProblems = (
  tables: TablesDeclaration,
  table: string,
  name: string,
  column: DeclareOnlyColumnDeclaration
): string[] => {
  const here = `${table}.${name}`
  const resolved = resolveType(tables, table, name)
  const type = resolved.kind === 'declared' ? resolved.type : undefined
  const problems: string[] = []
  if (column.default !== undefined) {
    problems.push(...logicalProblems(here, 'default', column.default))
    if (
      typeof column.default === 'object' &&
      'uuid' in column.default &&
      type &&
      !['uuid', 'id', 'key', 'text'].includes(type) &&
      !(
        BOUNDED_STRING.exec(type) && Number(BOUNDED_STRING.exec(type)![1]) >= 36
      )
    ) {
      problems.push(
        `'${here}' is ${type}, so it cannot default to { uuid: true }. It needs a uuid, id, key, text or string(36) or longer column.`
      )
    }
  }
  if (column.onUpdate !== undefined) {
    problems.push(...logicalProblems(here, 'onUpdate', column.onUpdate))
    if (
      typeof column.onUpdate === 'object' &&
      'now' in column.onUpdate &&
      type &&
      !TIMESTAMP_TYPES.has(type)
    ) {
      problems.push(
        `'${here}' is ${type}, so it cannot take onUpdate { now: true }. It needs a timestamp or timestamptz column.`
      )
    }
  }
  return problems
}

const validate = (tables: TablesDeclaration): void => {
  for (const [table, declaration] of Object.entries(tables)) {
    const columns = declaration.columns
    const known = (names: readonly string[], what: string) => {
      for (const name of names) {
        if (!columns[name]) {
          throw new Error(
            `Table '${table}' names '${name}' in its ${what}, which is not one of its columns.`
          )
        }
      }
    }
    const primaryKey = declaration.primaryKey
      ? constraint(declaration.primaryKey).columns
      : []
    known(primaryKey, 'primary key')
    for (const group of declaration.unique ?? [])
      known(constraint(group).columns, 'unique constraints')
    for (const index of declaration.indexes ?? []) {
      known(index.columns, 'indexes')
      if (index.where !== undefined) {
        const problems = engineSqlProblems(
          `Index on '${table}' (${index.columns.join(', ')}) where`,
          index.where
        )
        if (problems.length > 0) throw new Error(problems.join(' '))
      }
    }

    if (declaration.checks !== undefined) {
      if (
        !declaration.checks ||
        typeof declaration.checks !== 'object' ||
        Array.isArray(declaration.checks)
      )
        throw new Error(
          `'${table}.checks' must be a record of named expressions.`
        )
      for (const [key, rule] of Object.entries(declaration.checks)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key))
          throw new Error(`Invalid check name '${key}' on '${table}'.`)
        validateRule(declaration, `${table}.${key}`, rule)
      }
    }
    const columnKeys = Object.entries(columns).filter(([, c]) => c.primaryKey)
    if (declaration.primaryKey && columnKeys.length > 0) {
      throw new Error(
        `Table '${table}' declares a primary key on the table and on column '${columnKeys[0]![0]}'. Use one: the table's for a composite key.`
      )
    }
    if (columnKeys.length > 1) {
      throw new Error(
        `Table '${table}' marks ${columnKeys.map(([name]) => `'${name}'`).join(' and ')} as primary keys. A composite key goes in the table's 'primaryKey'.`
      )
    }

    for (const [name, column] of Object.entries(columns)) {
      const here = `${table}.${name}`
      const bounded = column.type ? BOUNDED_STRING.exec(column.type) : null
      if (column.type && !SIMPLE_TYPES.has(column.type) && !bounded) {
        throw new Error(
          `'${here}' has type '${column.type}', which is not a column type.`
        )
      }
      if (bounded && Number(bounded[1]) < 1) {
        throw new Error(
          `'${here}' has type '${column.type}'. A bounded string needs a length of at least 1.`
        )
      }
      if (!column.type && !column.references && !declaration.declareOnly) {
        throw new Error(
          `'${here}' has no type. Give it one, or a 'references' to take its target's.`
        )
      }
      if (column.onDelete && !column.references) {
        throw new Error(
          `'${here}' sets onDelete without a 'references' for it to apply to.`
        )
      }
      if (
        column.onDelete === 'setNull' &&
        (column.required || column.primaryKey || primaryKey.includes(name))
      ) {
        throw new Error(
          `'${here}' is required, so onDelete 'setNull' could never succeed. Make it optional, or choose another onDelete.`
        )
      }
      if (column.references) {
        const [targetTable, targetColumn] = splitTarget(column.references, here)
        if (
          tables[targetTable] &&
          !tables[targetTable]!.columns[targetColumn]
        ) {
          throw new Error(
            `'${here}' references '${column.references}', but '${targetTable}' declares no column '${targetColumn}'.`
          )
        }
        resolveType(tables, table, name)
      }
      if (
        column.stored !== undefined &&
        (typeof column.stored !== 'boolean' || !column.computed)
      )
        throw new Error(
          `'${here}' requires a computed column for boolean 'stored'.`
        )
      if (column.computed !== undefined) {
        for (const key of [
          'default',
          'onUpdate',
          'references',
          'primaryKey',
        ] as const) {
          if (
            column[key] !== undefined ||
            (key === 'primaryKey' && primaryKey.includes(name))
          )
            throw new Error(
              `'${here}' is computed, so it cannot have '${key}'.`
            )
        }
        if (column.computed === true) {
          if (column.stored !== undefined)
            throw new Error(
              `'${here}' is computed by a migration. Set storage in the migration.`
            )
        } else validateRule(declaration, here, column.computed, true)
      }
      if (column.check !== undefined)
        validateRule(declaration, here, column.check)
      const problems = [
        ...constraintProblems(tables, table, name, column),
        ...logicalColumnProblems(tables, table, name, column),
      ]
      if (problems.length > 0) throw new Error(problems.join(' '))
    }
  }
}

/** SQLite can add only a virtual column later; postgres stores unless told not to. */
const isStored = (column: DeclareOnlyColumnDeclaration, engine: DbEngine) =>
  column.stored ?? engine !== 'sqlite'

/** What a declaration asks for that the engine in use cannot do. */
const engineProblems = (
  table: string,
  declared: TableDeclaration,
  keyed: ReadonlySet<string>,
  engine: DbEngine
) => {
  const refuse = (message: string) => {
    throw new Error(message)
  }
  for (const [name, column] of Object.entries(declared.columns)) {
    const here = `'${table}.${name}'`
    if (engine === 'sqlite' && column.computed && column.stored) {
      refuse(
        `${here} is a stored computed column, which SQLite cannot add to an existing table. Remove 'stored'.`
      )
    }
    if (engine === 'sqlite' && column.check) {
      refuse(
        `${here} has a check, which Pikku cannot keep on SQLite: SQLite cannot add or change one later.`
      )
    }
    if (engine === 'postgres' && column.computed && column.stored === false) {
      if (keyed.has(name)) {
        refuse(
          `${here} is virtual and indexed or part of a key, which postgres does not support. Set 'stored: true'.`
        )
      }
    }
  }
  if (engine === 'sqlite' && Object.keys(declared.checks ?? {}).length > 0) {
    refuse(
      `'${table}' has checks, which Pikku cannot keep on SQLite: SQLite cannot add or change one later.`
    )
  }
}

/** Declarations are loaded without a TypeScript check. */
function validateRule(
  table: TableDeclaration,
  here: string,
  rule: unknown,
  computed = false
) {
  if (table.declareOnly || !rule || typeof rule !== 'object') {
    throw new Error(`'${here}' needs a row expression on a managed table.`)
  }
  const { columns } = compileRowExpression(rule as RowExpression)
  if (!columns.length)
    throw new Error(`A rule at '${here}' must reference a column.`)
  for (const used of columns) {
    if (!Object.hasOwn(table.columns, used))
      throw new Error(
        `A rule at '${here}' uses '${used}', which the table does not declare.`
      )
    if (computed && table.columns[used]!.computed)
      throw new Error(
        `'${here}' is computed from '${used}', which is computed too.`
      )
  }
}

/**
 * The columns a declaration references outside itself, which something else
 * has to have created first — the `requires` of the `PikkuSchema` it becomes.
 *
 * In physical names, because `resolveRequirements` matches them against
 * introspection.
 */
export const tableRequirements = (
  tables: TablesDeclaration,
  owner = 'another source'
): SchemaRequirement[] => {
  const seen = new Set<string>()
  const requirements: SchemaRequirement[] = []
  for (const declaration of Object.values(tables)) {
    for (const column of Object.values(declaration.columns)) {
      if (!column.references) continue
      const [table, target] = column.references.split('.') as [string, string]
      const declared = tables[table]?.columns[target]
      if (declared && (declared.type || declared.references)) continue
      const requirement = { table: snake(table), column: snake(target), owner }
      const key = `${requirement.table}.${requirement.column}`
      if (seen.has(key)) continue
      seen.add(key)
      requirements.push(requirement)
    }
  }
  return requirements
}

const createTable = (
  tables: TablesDeclaration,
  table: string,
  declaration: TableDeclaration
): SchemaStatementFactory => {
  const keyed = keyedColumns(tables, table)
  return (db, types: RequiredTypes, ctx) => {
    const postgres = isPostgres(db)
    const engine = engineOf(db, ctx)
    engineProblems(table, declaration, keyed, engine)
    let builder = db.schema.createTable(table)
    const foreignKeys: Record<string, ForeignKeyTarget> = {}
    for (const [name, column] of Object.entries(declaration.columns) as [
      string,
      DeclareOnlyColumnDeclaration,
    ][]) {
      const resolved = resolveType(tables, table, name)
      const type =
        resolved.kind === 'declared'
          ? dataType(resolved.type, keyed.has(name), ctx, postgres)
          : // Compiled without a database there is no type to read; only the shape matters.
            sql.raw(
              types[`${snake(resolved.table)}.${snake(resolved.column)}`] ??
                'text'
            )
      builder = builder.addColumn(name, type, (col) => {
        if (column.primaryKey) col = col.primaryKey()
        if (column.required) col = col.notNull()
        const { computed } = column
        if (computed === true)
          throw new Error(`'${table}.${name}' must be created by a migration.`)
        if (computed) {
          col = col.generatedAlwaysAs(compileRowExpression(computed).expression)
          if (isStored(column, engine)) col = col.stored()
        }
        if (column.unique) col = col.unique()
        if (column.default !== undefined) {
          col = col.defaultTo(
            defaultValue(column, engine, ctx, `${table}.${name}`)
          )
        }
        if (column.onUpdate !== undefined && engine === 'mysql') {
          if (!(
            typeof column.onUpdate === 'object' && 'now' in column.onUpdate
          )) {
            throw new Error(
              `${table}.${name} has an onUpdate other than { now: true }, which MySQL cannot express as a column attribute. Write the trigger in a migration.`
            )
          }
          col = col.modifyEnd(sql`on update CURRENT_TIMESTAMP`)
        }
        if (column.references) {
          col = ctx.references(col, column.references, column.onDelete)
        }
        // SQLite gets none: it cannot drop or change a CHECK without rebuilding
        // the table, so Pikku leaves enforcement there to the app's validation.
        for (const check of postgres || ctx.mysql
          ? columnChecks(table, name, column)
          : []) {
          col = col.modifyEnd(
            sql`constraint ${sql.id(check.name)} check (${check.test})`
          )
        }
        return col
      })
      if (column.references) {
        foreignKeys[name] = {
          target: column.references,
          onDelete: column.onDelete ?? 'restrict',
        }
      }
    }
    if (declaration.primaryKey) {
      const { columns, name } = constraint(declaration.primaryKey)
      builder = builder.addPrimaryKeyConstraint(name ?? `${snake(table)}_pk`, [
        ...columns,
      ] as never)
    }
    for (const group of declaration.unique ?? []) {
      const { columns, name } = constraint(group)
      builder = builder.addUniqueConstraint(
        name ?? `${snake(table)}_${columns.map(snake).join('_')}_key`,
        [...columns] as never
      )
    }
    if (postgres || ctx.mysql) {
      // MySQL only permits references to other columns in table constraints.
      for (const [name, column] of Object.entries(declaration.columns)) {
        if (column.check)
          builder = builder.addCheckConstraint(
            checkName(table, name, 'custom'),
            compileRowExpression(column.check).expression
          )
      }
      for (const [name, rule] of Object.entries(declaration.checks ?? {})) {
        builder = builder.addCheckConstraint(
          checkName(table, name, 'rule'),
          compileRowExpression(rule).expression
        )
      }
    }
    return builder.$call(ctx.foreignKeys(table, foreignKeys))
  }
}

const createIndex = (
  table: string,
  columns: readonly string[],
  options: { unique?: boolean; where?: EngineSql; name?: string }
): SchemaStatementFactory => {
  const name =
    options.name ?? `${snake(table)}_${columns.map(snake).join('_')}_idx`
  return (db, _types, ctx) => {
    if (options.where && ctx.mysql) {
      throw new Error(
        `Index '${name}' on '${table}' is partial, and MySQL has no partial indexes. ` +
          'Drop the where, or write this index by hand in a migration.'
      )
    }
    let builder = db.schema
      .createIndex(name)
      .on(table)
      .columns([...columns])
    if (options.unique) builder = builder.unique()
    if (options.where) {
      builder = builder.where(
        sql.raw<SqlBool>(
          sqlFor(
            options.where,
            engineOf(db, ctx),
            `Index '${name}' on '${table}' where`
          )
        )
      )
    }
    return builder
  }
}

/** The one Postgres function every `onUpdate` trigger calls. */
export const ON_UPDATE_FUNCTION = 'pikku_on_update'

/** The trigger that keeps one column's `onUpdate`, named so a later diff finds it again. */
export const onUpdateTriggerName = (table: string, column: string): string => {
  const plain = `${snake(table)}_${snake(column)}_on_update`
  if (Buffer.byteLength(plain) <= MAX_NAME_BYTES) return plain
  const hash = createHash('sha1')
    .update(`${snake(table)}\0${snake(column)}`)
    .digest('hex')
    .slice(0, 8)
  return `${plain.slice(0, MAX_NAME_BYTES - 'on_update'.length - hash.length - 2)}_${hash}_on_update`
}

const bound = (
  db: Kysely<any>,
  fragment: ReturnType<typeof sql>
): SchemaStatement => ({
  execute: () => fragment.execute(db),
  compile: () => fragment.compile(db),
})

/**
 * The function every Postgres `onUpdate` trigger shares. It evaluates the
 * expression the trigger hands it and writes the result into the named column;
 * the trigger's own `when` decides whether the statement left the column alone.
 */
const onUpdateFunction = (): SchemaStatementFactory => (db, _types, ctx) =>
  isPostgres(db)
    ? bound(
        db,
        sql`create or replace function ${ctx.table(ON_UPDATE_FUNCTION)}() returns trigger language plpgsql as $pikku$
declare
  computed jsonb;
begin
  execute format('select to_jsonb(%s)', tg_argv[1]) into computed;
  new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], computed));
  return new;
end
$pikku$`
      )
    : undefined

/**
 * The trigger that sets one column when an `UPDATE` did not. Postgres runs the
 * shared function before the row is written; SQLite sets it after, guarded so
 * the trigger's own write does not fire it again. MySQL has the column attribute
 * instead and needs none.
 */
const onUpdateTrigger =
  (
    table: string,
    column: string,
    value: ColumnOnUpdate
  ): SchemaStatementFactory =>
  (db, _types, ctx) => {
    const engine = engineOf(db, ctx)
    if (engine === 'mysql') return undefined
    const what = `${table}.${column} onUpdate`
    const expression = logicalText(value, engine, what)
    const [t, c] = [sql.id(snake(table)), sql.id(snake(column))]
    const name = sql.id(onUpdateTriggerName(table, column))
    if (engine === 'postgres') {
      return bound(
        db,
        sql`create trigger ${name} before update on ${ctx.table(snake(table))} for each row when (new.${c} is not distinct from old.${c}) execute function ${ctx.table(ON_UPDATE_FUNCTION)}(${sql.lit(snake(column))}, ${sql.lit(expression)})`
      )
    }
    const target = sql.raw(`(${expression})`)
    return bound(
      db,
      sql`create trigger ${name} after update on ${t} for each row when new.${c} is old.${c} and new.${c} is not ${target} begin update ${t} set ${c} = ${target} where rowid = new.rowid; end`
    )
  }

/**
 * Compile a plain table declaration into the statements a `PikkuSchema`
 * carries: every managed table in declaration order, then every index. A
 * `declareOnly` table is validated but emits nothing.
 *
 * The declaration is checked up front, so a mistake in it is a sentence naming
 * the column rather than a database error. Dialect differences are settled when
 * a statement is bound to a database: MySQL gets bounded key types and
 * table-level foreign keys, postgres gets `timestamptz`, `uuid` and `jsonb`.
 *
 * A column that references something outside the declaration takes its type
 * from `types`, which `resolveRequirements` fills in from
 * `tableRequirements(decl)`.
 */
export const compileTables = (
  tables: TablesDeclaration
): SchemaStatementFactory[] => {
  validate(tables)
  // A `declareOnly` table is described for validation and for the types other
  // tables reference, but something else creates it: nothing is emitted for it.
  const managed = Object.entries(tables).filter(
    ([, declaration]) => declaration.declareOnly !== true
  )
  const creates = managed.map(([table, declaration]) =>
    createTable(tables, table, declaration)
  )
  const onUpdates = managed.flatMap(([table, declaration]) =>
    Object.entries(declaration.columns).flatMap(([name, column]) =>
      column.onUpdate === undefined
        ? []
        : [onUpdateTrigger(table, name, column.onUpdate)]
    )
  )
  const indexes = managed.flatMap(([table, declaration]) => [
    ...Object.entries(declaration.columns)
      .filter(([, column]) => column.index)
      .map(([name]) => createIndex(table, [name], {})),
    ...(declaration.indexes ?? []).map((index) =>
      createIndex(table, index.columns, index)
    ),
  ])
  return [
    ...creates,
    ...indexes,
    ...(onUpdates.length > 0 ? [onUpdateFunction()] : []),
    ...onUpdates,
  ]
}
