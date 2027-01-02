import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type {
  ColumnAnnotation,
  ColumnType,
  TableAnnotations,
  TablesDeclaration,
} from '@pikku/core/db'
import type { PikkuSchema } from '../schema/pikku-schema.types.js'
import {
  isSqliteBackfillDefault,
  isSqliteIsoNow,
} from './collection-timestamps.js'
import { typeFamilyOf, type TypeFamily } from './column-family.js'
import type { ColumnInfo } from './db-introspector.js'
import { snakeCase } from './snake-case.js'

/** Where a project declares its own tables, relative to its root. */
export const TABLES_FILE = 'db/tables.ts'

/** A loaded `db/tables.ts`. */
export interface LoadedDeclaration {
  /** The tables `pikku db generate` writes SQL for. */
  schema: PikkuSchema
  /** The `declareOnly` tables: described here, created by something else. */
  declareOnly: TablesDeclaration
  /** Every column's annotations, keyed by physical table, then column. */
  annotations: TableAnnotations
  /** The columns declared with `renamedFrom`, in physical names. */
  renames: ColumnRename[]
  /** The tables declared with `renamedFrom`, in physical names. */
  renamedTables: TableRename[]
  /** Who declared each table (physical name), when it was not `db/tables.ts`: what messages name. */
  owners?: Record<string, string>
  /** The tables (physical names) that back one of the app's collections, read once with the declaration. */
  collectionTables?: string[]
}

/** A column that is the old one under a new name. */
export interface ColumnRename {
  table: string
  from: string
  to: string
  /** Every earlier name, when the declaration lists them. `from` is one of these. */
  names?: string[]
}

/** A table that is the old one under a new name. */
export interface TableRename {
  from: string
  to: string
  /** Every earlier name, when the declaration lists them. `from` is one of these. */
  names?: string[]
}

/** A declaration of nothing: what an app with no `db/tables.ts` declares of its own. */
export const emptyDeclaration = (): LoadedDeclaration => ({
  schema: { name: APP_TABLES_SOURCE, tables: {} },
  declareOnly: {},
  annotations: {},
  renames: [],
  renamedTables: [],
})

/** Every table a declaration names, managed or not, in physical names. */
export const declaredTableNames = (
  declaration: LoadedDeclaration
): { managed: string[]; declareOnly: string[] } => ({
  managed: Object.keys(declaration.schema.tables).map(snakeCase),
  declareOnly: Object.keys(declaration.declareOnly).map(snakeCase),
})

// ─── The record of what was declared ─────────────────────────────────────────

const TABLES_MARKER = '-- pikku:tables '

/** The header line recording which tables a generated migration declared. */
export const declaredTablesMarker = (tables: Iterable<string>): string =>
  `${TABLES_MARKER}${[...tables].join(', ')}`

/** Whether a migration says which tables were declared. */
export const declaredTablesIn = (sql: string): boolean =>
  sql.split('\n').some((line) => line.startsWith(TABLES_MARKER))

const ROW_CHECKS_MARKER = '-- pikku:row-checks '

export const rowCheckMarker = (keys: Iterable<string>) =>
  `${ROW_CHECKS_MARKER}${JSON.stringify([...keys].sort())}`

/** The marker lines of each migration file, by name: all that is asked of a file already applied. */
export type MigrationRecords = Record<string, string>

export interface AppliedMigrations {
  files: ReadonlySet<string>
  history: string[]
  /** What a shipped build carries of the files that are not beside it. */
  records?: MigrationRecords
}

/** The files in order, with what is known of each: its text, or the markers a build carried. */
const migrationFiles = (
  migrationsDir: string,
  records: MigrationRecords = {}
): { file: string; sql: string }[] => {
  const known = new Map(Object.entries(records))
  if (existsSync(migrationsDir)) {
    for (const file of readdirSync(migrationsDir)) {
      if (file.endsWith('.sql')) {
        known.set(file, readFileSync(join(migrationsDir, file), 'utf8'))
      }
    }
  }
  return [...known.keys()]
    .sort()
    .map((file) => ({ file, sql: known.get(file)! }))
}

/** The markers of the project's migration files, for a build to carry. */
export const migrationRecords = (migrationsDir: string): MigrationRecords =>
  Object.fromEntries(
    migrationFiles(migrationsDir).flatMap(({ file, sql }) => {
      const markers = sql
        .split('\n')
        .filter(
          (line) =>
            line.startsWith(TABLES_MARKER) || line.startsWith(ROW_CHECKS_MARKER)
        )
      return markers.length > 0 ? [[file, markers.join('\n')]] : []
    })
  )

/**
 * Whether the database was last changed by a generated file nobody has any
 * more. Then nothing says what was declared in it, and that is not the same as
 * nothing having been declared.
 */
export const recordIsLost = (
  migrationsDir: string,
  live: AppliedMigrations
): boolean => {
  if (live.history.some(declaredTablesIn)) return false
  const last = [...live.files]
    .filter((file) => file.endsWith(`-${APP_TABLES_SOURCE}.sql`))
    .sort()
    .at(-1)
  return (
    last !== undefined &&
    !migrationFiles(migrationsDir, live.records).some(
      ({ file }) => file === last
    )
  )
}

/**
 * Every table a generated migration has recorded as declared.
 *
 * What tells "removed from the declaration" apart from "never in it". A table
 * in the migrations that the declaration does not name is an ordinary
 * hand-written table, unless a migration says otherwise, and the migrations are
 * what can say so: they are the one record that travels with the project.
 */
export function recordedDeclaredTables(
  migrationsDir: string,
  rowChecks?: Set<string>,
  /**
   * What a database itself knows: the files it applied, and the SQL that is in
   * no file. Each marker names everything declared at the time, so here only the
   * last one counts. A name from an older one was let go of, and a table with
   * that name now may be one a person made.
   */
  live?: AppliedMigrations
): Set<string> {
  const recorded = new Set<string>()
  const files = migrationFiles(migrationsDir, live?.records).filter(
    ({ file }) => !live || live.files.has(file)
  )
  const kept = (live?.history ?? []).map((sql) => ({
    file: "the database's history",
    sql,
  }))
  for (const { file, sql } of [...files, ...kept]) {
    for (const line of sql.split('\n')) {
      if (rowChecks && line.startsWith(ROW_CHECKS_MARKER)) {
        const keys: unknown = JSON.parse(line.slice(ROW_CHECKS_MARKER.length))
        if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string'))
          throw new Error(`Invalid row check metadata in ${file}`)
        rowChecks.clear()
        for (const key of keys) rowChecks.add(key)
      }
      if (!line.startsWith(TABLES_MARKER)) continue
      if (live) recorded.clear()
      for (const table of line.slice(TABLES_MARKER.length).split(',')) {
        if (table.trim()) recorded.add(table.trim())
      }
    }
  }
  return recorded
}

// ─── Comparing a declared table with what the migrations hold ────────────────

/** The current timestamp as each engine reports it: `now()` on postgres, `CURRENT_TIMESTAMP` elsewhere. */
const isNow = (value: string): boolean =>
  /^(now\(\)|current_timestamp(\(\))?)$/i.test(value.trim())

/** Case folds only outside a string literal: `'A'` and `'a'` are different defaults. */
const sameDefault = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return a === b
  if (isNow(a) && isNow(b)) return true
  return /['"]/.test(a) || /['"]/.test(b)
    ? a.trim() === b.trim()
    : a.trim().toLowerCase() === b.trim().toLowerCase()
}

const typeOf = (column: ColumnInfo): string =>
  `${column.type} ${column.udtName ?? ''}`
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()

/** The ways one existing column differs from its declaration. */
function columnChanges(
  desired: ColumnInfo,
  actual: ColumnInfo,
  dialect?: string,
  stamped = false
): string[] {
  const changes: string[] = []
  if (
    Boolean(desired.generated) !== Boolean(actual.generated) ||
    desired.generationExpression !== actual.generationExpression ||
    desired.generationStored !== actual.generationStored
  ) {
    changes.push('the computed expression or storage mode changed')
  }
  if (typeOf(desired) !== typeOf(actual)) {
    changes.push(
      `type is ${actual.type} in the migrations and ${desired.type} in the declaration`
    )
  }
  if (desired.pk !== actual.pk) {
    changes.push(
      desired.pk ? 'it became a primary key' : 'it stopped being a primary key'
    )
  }
  // Only sqlite lets a primary key be nullable on paper, and it says so
  // differently depending on how the key was spelled.
  if (desired.notNull !== actual.notNull && !(desired.pk && actual.pk)) {
    changes.push(
      desired.notNull ? 'it became NOT NULL' : 'it stopped being NOT NULL'
    )
  }
  // A collection date column on sqlite takes the time as ISO text. A table
  // created before that, or a column `generate` added to a table that exists
  // (with the time of the migration as a literal), has the default it had then;
  // only the system date columns are let off.
  const backfilled =
    dialect === 'sqlite' &&
    stamped &&
    desired.defaultValue !== null &&
    (isNow(desired.defaultValue) || isSqliteIsoNow(desired.defaultValue)) &&
    actual.defaultValue !== null &&
    (isSqliteBackfillDefault(actual.defaultValue) ||
      isNow(actual.defaultValue) ||
      isSqliteIsoNow(actual.defaultValue))
  if (!backfilled && !sameDefault(desired.defaultValue, actual.defaultValue)) {
    changes.push(
      `default is ${actual.defaultValue ?? 'none'} in the migrations and ${desired.defaultValue ?? 'none'} in the declaration`
    )
  }
  return changes
}

/** A change a migration makes that loses data or breaks what runs against it. */
export interface DestructiveChange {
  kind: 'dropColumn' | 'dropTable'
  table: string
  /** The column dropped. */
  column?: string
  /** What a person approves, one line: `DROP COLUMN note.legacy_flag: its data is lost`. */
  what: string
}

/**
 * What stops a declared table being brought into line by adding to it, and what
 * can be done with approval.
 *
 * A column that is gone loses its data when dropped, so it is returned as a
 * destructive change for a person to approve rather than refused outright; a
 * rename (see `renamedFrom`) was applied to `actual` by the caller before this
 * runs. Changing a type or a constraint can fail on existing rows, or rewrite
 * them, and nothing here can tell which, so those stay refusals.
 * `migrationsDir` is named because this is the one moment the command hands the
 * decision back, and that person needs to know where to act.
 */
export function refuseTableChanges(
  table: string,
  desired: Map<string, ColumnInfo>,
  actual: Map<string, ColumnInfo>,
  migrationsDir: string,
  rootDir: string,
  declaredIn: string = TABLES_FILE,
  dialect?: string,
  isStamped: (column: string) => boolean = () => false
): { refusals: string[]; destructive: DestructiveChange[] } {
  const refusals: string[] = []
  const destructive: DestructiveChange[] = []
  const where = relative(rootDir, migrationsDir)
  const added = [...desired.keys()].filter((c) => !actual.has(c))
  const gone = [...actual.keys()].filter((c) => !desired.has(c))

  for (const column of gone) {
    const moved =
      added.length > 0
        ? ` (if it moved to ${added.join(' or ')}, declare that column with renamedFrom: '${column}' instead)`
        : ''
    destructive.push({
      kind: 'dropColumn',
      table,
      column,
      what: `DROP COLUMN ${table}.${column}: its data is lost${moved}${declaredIn === TABLES_FILE ? '' : ` (declared by ${declaredIn})`}`,
    })
  }

  for (const [name, column] of desired) {
    const existing = actual.get(name)
    if (!existing) {
      if (column.pk) {
        refusals.push(
          `${table}.${name} is a new primary key on a table that already exists. That rewrites ` +
            `the table, so a person writes that migration in ${where}.`
        )
      } else if (
        !column.generated &&
        column.notNull &&
        column.defaultValue === null
      ) {
        refusals.push(
          `${table}.${name} is new and NOT NULL with no default, so there is no value for the rows ` +
            `${table} already has. Give it a default in ${declaredIn}, or make it nullable.`
        )
      }
      continue
    }
    const changes = columnChanges(column, existing, dialect, isStamped(name))
    if (changes.length > 0) {
      refusals.push(
        `${table}.${name} differs from the migrations: ${changes.join('; ')}. generate does not change ` +
          `an existing column's type or constraints. Change ${declaredIn} to match, or a person writes ` +
          `that change in ${where}.`
      )
    }
  }
  return { refusals, destructive }
}

/**
 * The families a declared type may be found as. Loose where an engine has no
 * such type and stores it as another: sqlite keeps dates as text or numbers
 * and a boolean as an integer.
 */
const acceptedFamilies = (type: ColumnType, dialect: string): TypeFamily[] => {
  const dates: TypeFamily[] =
    dialect === 'sqlite' ? ['timestamp', 'text', 'integer'] : ['timestamp']
  switch (type) {
    case 'id':
      return ['text', 'uuid', 'integer', 'bigint']
    case 'key':
      return ['text', 'uuid']
    case 'integer':
      return dialect === 'sqlite' ? ['integer', 'bigint'] : ['integer']
    case 'bigint':
      return dialect === 'sqlite' ? ['bigint', 'integer'] : ['bigint']
    case 'real':
    case 'double':
      return ['real']
    case 'boolean':
      return ['boolean', 'integer']
    case 'timestamp':
    case 'timestamptz':
      return dates
    case 'uuid':
      return ['uuid', 'text']
    case 'json':
      return ['json', 'text']
    default:
      return ['text']
  }
}

const KIND_FAMILIES: Record<
  NonNullable<ColumnAnnotation['kind']>,
  (dialect: string) => TypeFamily[]
> = {
  date: (dialect) =>
    dialect === 'sqlite' ? ['timestamp', 'text', 'integer'] : ['timestamp'],
  bool: () => ['boolean', 'integer'],
  json: () => ['json', 'text'],
  uuid: () => ['uuid', 'text'],
  bigint: () => ['bigint', 'integer'],
}

/**
 * What a primitive `tsType` claims the column reads as, against what a column
 * of that family really reads as on this dialect. Only the primitives are
 * judged: any other `tsType` is a refinement (a union, a JSON shape) that the
 * family cannot contradict.
 */
const PRIMITIVE_READS: Record<
  string,
  (family: TypeFamily, dialect: string) => boolean
> = {
  number: (family, dialect) =>
    family === 'integer' ||
    family === 'real' ||
    (dialect !== 'postgres' && (family === 'bigint' || family === 'decimal')),
  string: (family, dialect) =>
    family === 'text' ||
    family === 'uuid' ||
    family === 'timestamp' ||
    (dialect !== 'sqlite' && family === 'decimal') ||
    (dialect === 'postgres' && family === 'bigint'),
  boolean: (family) => family === 'boolean',
  Uint8Array: (family) => family === 'bytea',
}

const readsAs = (family: TypeFamily, dialect: string): string =>
  (['number', 'string', 'boolean', 'Uint8Array'] as const).find((read) =>
    PRIMITIVE_READS[read]!(family, dialect)
  ) ?? family

/**
 * Where a `declareOnly` table disagrees with the table the migrations made.
 *
 * Nothing is generated for these, so nothing else would notice: a column that
 * is not there, or holds something other than what the declaration types it as,
 * would only surface as a wrong type in the generated schema.
 */
export function declareOnlyProblems(
  declareOnly: TablesDeclaration,
  existing: (table: string) => Map<string, ColumnInfo> | undefined,
  dialect: string
): string[] {
  const problems: string[] = []
  for (const [logical, declaration] of Object.entries(declareOnly)) {
    const table = snakeCase(logical)
    const actual = existing(table)
    if (!actual) {
      problems.push(
        `${TABLES_FILE} declares ${table} as declareOnly, but no migration creates it. ` +
          'Something else has to create a declareOnly table; drop declareOnly to have generate write it.'
      )
      continue
    }
    for (const [name, column] of Object.entries(declaration.columns)) {
      const at = `${table}.${snakeCase(name)}`
      const info = actual.get(snakeCase(name))
      if (!info) {
        problems.push(
          `${TABLES_FILE} declares ${at}, which the migrations do not create.`
        )
        continue
      }
      const family = typeFamilyOf(typeOf(info))
      if (!family) continue
      if (
        column.type &&
        !acceptedFamilies(column.type, dialect).includes(family)
      ) {
        problems.push(
          `${at} is ${info.type} in the migrations, which does not hold the '${column.type}' ${TABLES_FILE} declares.`
        )
      } else if (
        column.kind &&
        !KIND_FAMILIES[column.kind](dialect).includes(family)
      ) {
        problems.push(
          `${at} is ${info.type} in the migrations, which does not hold the kind '${column.kind}' ${TABLES_FILE} gives it.`
        )
      } else if (
        column.tsType &&
        column.tsType in PRIMITIVE_READS &&
        !column.kind &&
        column.type !== 'bigint' &&
        !PRIMITIVE_READS[column.tsType]!(family, dialect)
      ) {
        const advice =
          column.tsType === 'number' && family === 'bigint'
            ? " Declare type: 'bigint' (or kind: 'bigint') to read it as a number, checked against the safe range."
            : ` Drop the tsType to read it as ${readsAs(family, dialect)}.`
        problems.push(
          `${at} is ${info.type} in the migrations, which reads as ${readsAs(family, dialect)}, not the '${column.tsType}' ${TABLES_FILE} gives it as tsType.${advice}`
        )
      }
    }
  }
  return problems
}

// ─── onUpdate on a table something else creates ──────────────────────────────

/** What keeps an `onUpdate` in the schema the migrations alone define. */
export interface UpdateRules {
  /** Triggers, with the table each is on and its definition as the database reports it. */
  triggers: { name: string; table: string; definition: string }[]
}

/** Whether any column of a `declareOnly` table declares an `onUpdate`. */
export const declaresOnUpdate = (declareOnly: TablesDeclaration): boolean =>
  Object.values(declareOnly).some((table) =>
    Object.values(table.columns).some((column) => column.onUpdate !== undefined)
  )

/**
 * Where a `declareOnly` column declares an `onUpdate` that nothing the
 * migrations create provides.
 *
 * Nothing is generated for these tables, so a declaration that promised the
 * column would be kept current would otherwise be believed and never true. The
 * author writes the migration: a trigger.
 */
export function declareOnlyOnUpdateProblems(
  declareOnly: TablesDeclaration,
  rules: UpdateRules
): string[] {
  const problems: string[] = []
  for (const [logical, declaration] of Object.entries(declareOnly)) {
    const table = snakeCase(logical)
    for (const [name, column] of Object.entries(declaration.columns)) {
      if (column.onUpdate === undefined) continue
      const physical = snakeCase(name)
      const at = `${table}.${physical}`
      const provided = rules.triggers.some(
        (trigger) =>
          trigger.table === table &&
          new RegExp(`\\b${physical}\\b`, 'i').test(trigger.definition) &&
          /\bupdate\b/i.test(trigger.definition)
      )
      if (!provided) {
        problems.push(
          `${TABLES_FILE} declares onUpdate on ${at}, but the migrations create no ` +
            `UPDATE trigger for it. ` +
            `Nothing is generated for a declareOnly table, so write that migration, or drop the onUpdate.`
        )
      }
    }
  }
  return problems
}

/**
 * The source label of migrations written from `db/tables.ts`.
 *
 * Part of the contract, like every source name: a migration carries it in its
 * file name, and rename it and those tables stop reading as the app's.
 */
export const APP_TABLES_SOURCE = 'app-tables'
