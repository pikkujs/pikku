import {
  APP_TABLES_SOURCE,
  type ColumnRename,
  type LoadedDeclaration,
  TABLES_FILE,
  type TableRename,
  snakeCase,
  withCollectionTimestamps,
} from '@pikku/kysely/update'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  ColumnAnnotation,
  ColumnConstraints,
  TableAnnotations,
  TablesDeclaration,
} from '@pikku/core/db'
import { compileTables } from '@pikku/kysely'
import { loadFreshUserModule } from '../commands/load-user-project.js'
import { collectionTableNames } from './collection-tables.js'
import { ZOD_FORMATS } from './zod-codegen.js'
import { ensureDbLeaf } from './db-leaf.js'

/**
 * Where column annotations used to live, relative to a project's root. Nothing
 * reads it any more; a project that still has one is told where they went.
 */
export const RETIRED_ANNOTATIONS_FILE = 'db/annotations.ts'

/** Said wherever a project still has {@link RETIRED_ANNOTATIONS_FILE}. */
export const retiredAnnotationsMessage = `${RETIRED_ANNOTATIONS_FILE} is no longer read: move each entry onto its column in db/tables.ts (a table your migrations create is declared \`declareOnly: true\`) and delete the file, as docs/MIGRATION.md shows.`

/** The export of {@link TABLES_FILE} that holds the declaration. */
const TABLES_EXPORT = 'tables'

const ALLOWED_VALUES: Record<
  keyof ColumnAnnotation,
  readonly string[] | 'string' | 'false'
> = {
  security: ['public', 'private', 'pii', 'secret'],
  form: ['plain', 'hashed', 'wrapped', 'sealed'],
  classification: ['fake:email', 'fake:name', 'hash', 'keep'],
  kind: ['date', 'bool', 'json', 'uuid', 'bigint'],
  format: Object.keys(ZOD_FORMATS),
  keyId: 'string',
  tsType: 'string',
  description: 'string',
  input: 'false',
}

/** The constraint fields of a column, which the sidecar carries beside its annotations. */
const CONSTRAINT_FIELDS = new Set<string>([
  'enum',
  'min',
  'max',
  'minLength',
  'maxLength',
  'pattern',
])

/** The column fields that are not annotations. */
const COLUMN_FIELDS = new Set([
  ...CONSTRAINT_FIELDS,
  'computed',
  'stored',
  'check',
  'type',
  'required',
  'default',
  'onUpdate',
  'primaryKey',
  'unique',
  'index',
  'references',
  'onDelete',
  'renamedFrom',
])

const TABLE_FIELDS = new Set([
  'checks',
  'columns',
  'primaryKey',
  'unique',
  'indexes',
  'declareOnly',
  'renamedFrom',
])

/**
 * Check one column's annotations and return what is wrong with them.
 *
 * Dropping an unknown value would mean a typo in `security: 'pi'` leaves a
 * column with personal data at the default level with nothing said, so every
 * field is checked, and a field that is neither an annotation nor part of the
 * column's shape is refused.
 */
function columnProblems(at: string, column: Record<string, unknown>): string[] {
  const problems: string[] = []
  for (const [field, value] of Object.entries(column)) {
    if (COLUMN_FIELDS.has(field)) continue
    const allowed = ALLOWED_VALUES[field as keyof ColumnAnnotation]
    if (!allowed) {
      problems.push(`${at} has an unknown field '${field}'`)
    } else if (allowed === 'false') {
      if (value !== false) problems.push(`${at}.input must be false`)
    } else if (allowed === 'string') {
      if (typeof value !== 'string') {
        problems.push(`${at}.${field} must be a string`)
      }
    } else if (!allowed.includes(value as string)) {
      problems.push(
        `${at}.${field} is '${String(value)}', which is not one of ${allowed.join(', ')}`
      )
    }
  }
  return problems
}

/** The old names `renamedFrom` gives, one or a list, or nothing when it is neither. */
const oldNames = (value: unknown): string[] | undefined => {
  const names: unknown[] = Array.isArray(value) ? value : [value]
  return names.length > 0 &&
    names.every((name): name is string => typeof name === 'string' && !!name)
    ? names
    : undefined
}

/** A rename as declared: `names` says the list is all there ever were. */
const renameOf = (value: unknown, names: string[], to: string) => ({
  from: names[0]!,
  to,
  ...(Array.isArray(value) ? { names } : {}),
})

/**
 * What `renamedFrom` on the columns of one table asks for, and what is wrong
 * with it. A rename keeps the column's rows and nothing else, so it is refused
 * wherever the old name could still be in play: another column that has that
 * name, and a second column renamed from it.
 */
export function tableRenames(
  table: string,
  declaration: { columns: Record<string, Record<string, unknown>> }
): { renames: ColumnRename[]; problems: string[] } {
  const renames: ColumnRename[] = []
  const problems: string[] = []
  const named = new Set(Object.keys(declaration.columns).map(snakeCase))
  const claimed = new Set<string>()
  for (const [column, entry] of Object.entries(declaration.columns)) {
    if (entry.renamedFrom === undefined) continue
    const at = `${table}.${column}`
    const to = snakeCase(column)
    const declared = oldNames(entry.renamedFrom)
    if (!declared) {
      problems.push(
        `${at}.renamedFrom must be the column's old name, or a list of its old names`
      )
      continue
    }
    const from = [...new Set(declared.map(snakeCase))]
    const kept = declared.find((name) => named.has(snakeCase(name)))
    const twice = declared.find((name) => claimed.has(snakeCase(name)))
    for (const name of from) claimed.add(name)
    if (from.includes(to)) {
      problems.push(`${at}.renamedFrom is the column's own name`)
    } else if (kept) {
      problems.push(
        `${at}.renamedFrom is '${kept}', but ${table} still declares a column of that name`
      )
    } else if (twice) {
      problems.push(
        `${table} renames '${twice}' to two columns; a column can only be renamed once`
      )
    } else {
      renames.push({
        table: snakeCase(table),
        ...renameOf(entry.renamedFrom, from, to),
      })
    }
  }
  return { renames, problems }
}

/**
 * Read the `renamedFrom` of each table (keyed by declared name) into physical
 * renames, adding what is wrong with them to `problems`. A table is refused when
 * its old name is not a name, is its own, is still declared, or is the old name
 * of another table too.
 */
function tableRenameProblems(
  asked: Record<string, unknown>,
  declared: string[],
  problems: string[]
): TableRename[] {
  const renames: TableRename[] = []
  const names = new Set(declared.map(snakeCase))
  const claimedBy = new Map<string, string>()
  for (const [table, value] of Object.entries(asked)) {
    const old = oldNames(value)
    if (!old) {
      problems.push(
        `${table}.renamedFrom must be the table's old name, or a list of its old names`
      )
      continue
    }
    const from = [...new Set(old.map(snakeCase))]
    const to = snakeCase(table)
    const kept = old.find((name) => names.has(snakeCase(name)))
    const twice = old.find((name) => claimedBy.has(snakeCase(name)))
    const badName = old
      .map((name) => identifierProblem(`${table}.renamedFrom`, name))
      .find(Boolean)
    if (badName) {
      problems.push(badName)
    } else if (from.includes(to)) {
      problems.push(`${table}.renamedFrom is the table's own name`)
    } else if (kept) {
      problems.push(
        `${table}.renamedFrom is '${kept}', but the declaration still has a table of that name`
      )
    } else if (twice) {
      problems.push(
        `${claimedBy.get(snakeCase(twice))} and ${table} are both renamed from '${twice}'; a table can only be renamed once`
      )
    } else {
      for (const name of from) claimedBy.set(name, table)
      renames.push(renameOf(value, from, to))
    }
  }
  return renames
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * What a column says about itself beyond its shape: its annotations and its
 * constraints, which is what the codegen and the console read from the sidecar.
 */
export const annotationOf = (
  column: Record<string, unknown>
): ColumnAnnotation & ColumnConstraints => {
  const annotation = Object.fromEntries(
    Object.entries(column).filter(
      ([field, value]) =>
        (field in ALLOWED_VALUES || CONSTRAINT_FIELDS.has(field)) &&
        value !== undefined
    )
  ) as ColumnAnnotation & ColumnConstraints
  return column.type === 'bigint' && annotation.kind === undefined
    ? { ...annotation, kind: 'bigint' }
    : annotation
}

/**
 * Read `db/tables.ts`, or `null` when the project declares nothing. A
 * project that still has `db/annotations.ts` is refused, because those
 * annotations would otherwise be dropped without a word.
 *
 * The file's presence is the opt-in, so its absence changes nothing for a
 * project on hand-written migrations. A file that is present and cannot be read
 * is the opposite case and stops the command: carrying on would treat every
 * table it declares, and every classification on them, as if it were not there.
 */
export async function loadTableDeclaration(
  rootDir: string,
  outDir: string,
  options: { dialect?: string } = {}
): Promise<LoadedDeclaration | null> {
  if (existsSync(join(rootDir, RETIRED_ANNOTATIONS_FILE))) {
    throw new Error(retiredAnnotationsMessage)
  }
  const file = join(rootDir, TABLES_FILE)
  if (!existsSync(file)) return null

  // `db/tables.ts` imports `defineTables` from `#pikku/db`, and this load is
  // what writes the rest of the generated tree, so the leaf cannot wait for it.
  ensureDbLeaf(outDir)
  // `#pikku/*` keeps resolving into `<rootDir>/.pikku` when `--outDir` sends the
  // output elsewhere, so the leaf has to be there too.
  const addon = basename(outDir) === 'addon' ? 'addon' : ''
  ensureDbLeaf(join(rootDir, '.pikku', addon))

  let exported: unknown
  try {
    exported = (await loadFreshUserModule(file))[TABLES_EXPORT]
  } catch (error: any) {
    throw new Error(`${TABLES_FILE} could not be loaded: ${error.message}`)
  }

  if (isObject(exported) && Array.isArray(exported.statements)) {
    throw new Error(
      `${TABLES_FILE} exports the old \`defineTables({ statements })\` shape, which is gone: declare each table as \`{ columns }\` with \`defineTables\` from #pikku/db, as docs/MIGRATION.md shows.`
    )
  }
  if (!isObject(exported)) {
    throw new Error(
      `${TABLES_FILE} must export \`const ${TABLES_EXPORT} = defineTables({ ... })\`, with \`defineTables\` from #pikku/db.`
    )
  }

  // Every table that backs a collection has a created and an updated date.
  const collectionTables = await collectionTableNames(rootDir)
  return {
    ...parseDeclaration(
      withCollectionTimestamps(
        exported as TablesDeclaration,
        collectionTables,
        {
          dialect: options.dialect,
        }
      ) as Record<string, unknown>,
      TABLES_FILE
    ),
    collectionTables: collectionTables.map(snakeCase),
  }
}

/**
 * Check a declaration that is already in hand and read it into the form the
 * planner works from. Pure: `db/tables.ts` and an addon's published JSON both go
 * through it, so a declaration means the same thing wherever it came from.
 * `label` names the source in every message.
 */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * A name that reaches SQL, the `-- pikku:tables` marker and object keys. A comma
 * there would forge ownership of another table, so anything but a plain
 * identifier is refused rather than quoted or dropped.
 */
const identifierProblem = (what: string, name: string): string | null =>
  IDENTIFIER.test(name) && !FORBIDDEN_KEYS.has(name)
    ? null
    : `${what} ${JSON.stringify(name)} is not a plain identifier: use letters, digits and underscores, not starting with a digit, at most 63 characters`

export function parseDeclaration(
  exported: Record<string, unknown>,
  label: string
): LoadedDeclaration {
  const problems: string[] = []
  const annotations: TableAnnotations = {}
  const managed: TablesDeclaration = {}
  const renames: ColumnRename[] = []
  const declareOnly: TablesDeclaration = {}
  const renamedFrom: Record<string, unknown> = {}
  for (const [table, declaration] of Object.entries(exported)) {
    const badTable = identifierProblem('table', table)
    if (badTable) {
      problems.push(badTable)
      continue
    }
    if (!isObject(declaration) || !isObject(declaration.columns)) {
      problems.push(`${table} must be an object with its columns`)
      continue
    }
    for (const field of Object.keys(declaration)) {
      if (!TABLE_FIELDS.has(field)) {
        problems.push(`${table} has an unknown field '${field}'`)
      }
    }
    if (
      declaration.declareOnly &&
      (declaration.checks !== undefined ||
        Object.values(declaration.columns).some(
          (c) =>
            isObject(c) && ('computed' in c || 'check' in c || 'stored' in c)
        ))
    ) {
      problems.push(
        `${table} is declareOnly and cannot define computed columns or checks`
      )
    }
    const physical: TableAnnotations[string] = {}
    for (const [column, entry] of Object.entries(declaration.columns)) {
      const badColumn = identifierProblem(`${table} column`, column)
      if (badColumn) {
        problems.push(badColumn)
        continue
      }
      if (!isObject(entry)) {
        problems.push(`${table}.${column} must be an object`)
        continue
      }
      problems.push(...columnProblems(`${table}.${column}`, entry))
      const annotation = annotationOf(entry)
      if (Object.keys(annotation).length > 0) {
        physical[snakeCase(column)] = annotation
      }
    }
    if (Object.keys(physical).length > 0) {
      annotations[snakeCase(table)] = physical
    }
    if (
      declaration.declareOnly !== undefined &&
      typeof declaration.declareOnly !== 'boolean'
    ) {
      problems.push(
        `${table} has declareOnly ${JSON.stringify(declaration.declareOnly)}, which must be true or false`
      )
      continue
    }
    const target = declaration.declareOnly === true ? declareOnly : managed
    const asked = tableRenames(
      table,
      declaration as Parameters<typeof tableRenames>[1]
    )
    if (declaration.declareOnly === true) {
      if (asked.renames.length + asked.problems.length > 0) {
        problems.push(
          `${table} is declareOnly, so nothing generated renames its columns: renamedFrom has no effect there`
        )
      }
    } else {
      problems.push(...asked.problems)
      renames.push(...asked.renames)
    }
    target[table] = declaration as unknown as TablesDeclaration[string]
    if (declaration.renamedFrom !== undefined) {
      if (declaration.declareOnly === true) {
        problems.push(
          `${table} is declareOnly, so nothing generated renames it: renamedFrom has no effect there`
        )
      } else {
        renamedFrom[table] = declaration.renamedFrom
      }
    }
  }
  const renamedTables = tableRenameProblems(
    renamedFrom,
    Object.keys(exported),
    problems
  )
  if (problems.length > 0) {
    throw new Error(`${label}: ${problems.join('; ')}.`)
  }

  try {
    // Checks the whole declaration, references between both kinds included.
    compileTables({ ...managed, ...declareOnly })
  } catch (error: any) {
    throw new Error(`${label}: ${error.message}`)
  }

  return {
    schema: { name: APP_TABLES_SOURCE, tables: managed },
    declareOnly,
    annotations,
    renames,
    renamedTables,
  }
}
