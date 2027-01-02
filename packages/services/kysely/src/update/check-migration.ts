/**
 * Adding, dropping and changing a `CHECK` on a column that already exists, on
 * postgres. The probe that asks whether the rows already in
 * the table satisfy a new check is in `@pikku/migrator-sql`, since the runners
 * that apply migrations are what read it.
 *
 * SQLite cannot alter a constraint at all, so Pikku writes no CHECK there and
 * it is not here (see `sqlite-constraint-notice.ts`).
 */
import { checkProbeLine } from '@pikku/migrator-sql'
import type { ColumnCheck, ColumnInfo } from './db-introspector.js'
import { checkFingerprint, closingQuote } from './check-enums.js'

type Quote = (name: string) => string

/**
 * What changing the constraints of one existing column takes: the checks to
 * drop (by name) and the ones to add.
 */
export interface ConstraintPlan {
  drop: string[]
  add: ColumnCheck[]
  /** One sentence for each difference, for a message that has to name them. */
  reasons: string[]
}

/**
 * The shape of a name `checkName` gives: `<readable front>_<8 hex>_<kind>_check`.
 * The hash is of the table and column the check was generated for, so after a
 * table or column is renamed by hand the check keeps a name that no longer
 * matches `checkName` for where it sits. Recognising the shape, rather than the
 * exact name, is what lets such a check be found and replaced; a name a person
 * chose that does not have this shape is never touched.
 */
export const isRowCheck = (name: string) =>
  /_[0-9a-f]{8}_(?:rule|custom)_check$/.test(name)

const GENERATED_NAME =
  /_[0-9a-f]{8}_(?:enum|min|max|minlength|maxlength)_check$/

/** Whether `name` is one a declaration generated, for this column or for where it was before a rename. */
export const isGeneratedCheckName = (name: string): boolean =>
  GENERATED_NAME.test(name) || isRowCheck(name)

/**
 * How the constraints on an existing column differ from its declaration.
 *
 * A check counts as present when the migrations hold one of the same name and
 * condition, or the same condition under another name that stays, since a person
 * who hand-wrote a migration may have named it as they liked. A check this plan
 * drops never counts as present, so the declared bound is always left enforced
 * under its expected name.
 */
export function planConstraints(
  table: string,
  column: string,
  desired: Pick<ColumnInfo, 'checks'>,
  actual: Pick<ColumnInfo, 'checks'>
): ConstraintPlan {
  const wanted: ColumnCheck[] = desired.checks ?? []
  const held: ColumnCheck[] = actual.checks ?? []
  const plan: ConstraintPlan = { drop: [], add: [], reasons: [] }
  for (const check of held) {
    if (
      isGeneratedCheckName(check.name) &&
      !wanted.some((w) => w.name === check.name)
    ) {
      plan.drop.push(check.name)
      plan.reasons.push(
        wanted.some(
          (w) =>
            checkFingerprint(w.expression) ===
            checkFingerprint(check.expression)
        )
          ? `${check.name} (${check.expression}) is named for a table or column that has since been renamed`
          : `${check.name} (${check.expression}) is no longer declared`
      )
    }
  }
  const staying = held.filter((h) => !plan.drop.includes(h.name))
  for (const check of wanted) {
    const sameName = held.find((h) => h.name === check.name)
    if (sameName) {
      if (
        checkFingerprint(sameName.expression) !==
        checkFingerprint(check.expression)
      ) {
        plan.drop.push(check.name)
        plan.add.push(check)
        plan.reasons.push(
          `${check.name} is (${sameName.expression}) in the migrations and (${check.expression}) in the declaration`
        )
      }
    } else if (
      !staying.some(
        (h) =>
          checkFingerprint(h.expression) === checkFingerprint(check.expression)
      )
    ) {
      plan.add.push(check)
      plan.reasons.push(
        `${check.name} (${check.expression}) is not in the migrations`
      )
    }
  }
  return plan
}

/**
 * The condition of `constraint "name" check (...)` as a definition wrote it, or
 * `undefined` when it holds no such check. Taken from the SQL that creates the
 * column in a new table rather than from the introspected text, because that is
 * what the engine was given.
 */
export function inlineCheckExpression(
  definition: string,
  name: string
): string | undefined {
  const header = new RegExp(
    `constraint\\s+["\`]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["\`]\\s+check\\s*\\(`,
    'i'
  ).exec(definition)
  if (!header) return undefined
  const start = header.index + header[0].length
  let depth = 1
  let i = start
  while (i < definition.length) {
    const c = definition[i]!
    if (c === "'" || c === '"' || c === '`') {
      i = closingQuote(definition, i) - 1
    } else if (c === '(') {
      depth++
    } else if (c === ')') {
      depth--
      if (depth === 0) return definition.slice(start, i).trim()
    }
    i++
  }
  return undefined
}

/**
 * `expression` made single-spaced where it is code, and untouched inside a
 * string or a quoted identifier, where a run of spaces is part of the value.
 * A comment in it is refused: it would swallow whatever follows on its line.
 */
export function singleSpaced(expression: string): string {
  let out = ''
  let i = 0
  while (i < expression.length) {
    const ch = expression[i]!
    if (ch === "'" || ch === '"' || ch === '`') {
      const from = i
      i = closingQuote(expression, i)
      out += expression.slice(from, i)
    } else if (
      (ch === '-' && expression[i + 1] === '-') ||
      (ch === '/' && expression[i + 1] === '*')
    ) {
      throw new Error(
        `a comment in the check ${JSON.stringify(expression)} cannot be probed`
      )
    } else if (/\s/.test(ch)) {
      while (/\s/.test(expression[i] ?? '') && i < expression.length) i++
      out += ' '
    } else {
      out += ch
      i++
    }
  }
  return out.trim()
}

/** The `SELECT` that finds a row breaking `expression`, if the table has one. */
export function checkProbeSql(qualifiedTable: string, expression: string) {
  return `SELECT 1 FROM ${qualifiedTable} WHERE NOT (${singleSpaced(expression)}) LIMIT 1`
}

/** Where a check is added: the names for the probe, the quoted form for the SQL. */
export interface CheckTable {
  schema?: string
  table: string
  qualified: string
}

/**
 * The statements that add one check to a table that exists, and the probe line
 * that comes first.
 *
 * Postgres adds it `NOT VALID` and validates it in a second statement. That
 * split only shortens the time writes are blocked when the two run in separate
 * transactions; the migrator runs a whole migration in one, so there the table
 * stays locked from the add to the commit, validating scan included. It is kept
 * because it is the form a runner that does apply statements one at a time
 * benefits from, and costs nothing otherwise.
 */
export function addCheckStatements(
  where: CheckTable,
  name: string,
  expression: string,
  quote: Quote
): string[] {
  const probe = checkProbeLine({
    ...(where.schema ? { schema: where.schema } : {}),
    table: where.table,
    sql: checkProbeSql(where.qualified, expression),
  })
  const add = `ALTER TABLE ${where.qualified} ADD CONSTRAINT ${quote(name)} CHECK (${expression})`
  return [
    `${probe}\n${add} NOT VALID;`,
    `ALTER TABLE ${where.qualified} VALIDATE CONSTRAINT ${quote(name)};`,
  ]
}

/**
 * Every statement a column's constraint plan needs: the drops, then the adds.
 * The migration runs in one transaction, so replacing a check is atomic.
 */
export function checkChangeStatements(
  where: CheckTable,
  plan: { drop: string[]; add: { name: string; expression: string }[] },
  quote: Quote
): string[] {
  return [
    ...plan.drop.map(
      (name) => `ALTER TABLE ${where.qualified} DROP CONSTRAINT ${quote(name)};`
    ),
    ...plan.add.flatMap((check) =>
      addCheckStatements(where, check.name, check.expression, quote)
    ),
  ]
}
