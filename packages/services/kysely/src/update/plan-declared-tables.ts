import { relative } from 'node:path'
import {
  checkProbeLine,
  DESTRUCTIVE_MIGRATION_MARKER,
  splitStatements,
  statementShape,
  tableCreationSql,
  tableDefinitions,
  tablesInSourceOrder,
} from '@pikku/migrator-sql'
import { tableRequirements } from '../schema/compile-tables.js'
import { postgresVirtualColumnProblem } from '../schema/server-capabilities.js'
import {
  applyRenames,
  applyTableRenames,
  renameStatementsFor,
  skippedRenames,
} from './apply-renames.js'
import {
  checkChangeStatements,
  checkProbeSql,
  inlineCheckExpression,
  isRowCheck,
  planConstraints,
} from './check-migration.js'
import {
  collectionTimestampKind,
  findCollectionTimestamps,
  sqliteBackfillDefault,
} from './collection-timestamps.js'
import { addedColumn, dropColumnStatements } from './column-statements.js'
import {
  coveredIndexes,
  coveredUpdateRules,
  hiddenTables,
  sqliteDropCascades,
} from './covered.js'
import type { ColumnInfo } from './db-introspector.js'
import {
  declaredTableNames,
  declaredTablesIn,
  declareOnlyOnUpdateProblems,
  declareOnlyProblems,
  declaresOnUpdate,
  emptyDeclaration,
  declaredTablesMarker,
  recordedDeclaredTables,
  recordIsLost,
  refuseTableChanges,
  rowCheckMarker,
  TABLES_FILE,
  type DestructiveChange,
  type LoadedDeclaration,
} from './declaration.js'
import type { PlanTarget } from './plan-target.js'
import {
  coveredTable,
  diffSchemas,
  quoteIdentifier,
  type DesiredSchema,
  type SchemaMap,
  type SchemaSource,
} from './schema-map.js'
import { snakeCase } from './snake-case.js'
import { storedName } from './table-rename.js'

/**
 * What a declaration creates, given what already exists: the CLI applies it to
 * a throwaway database, a shipped build was given the answer when it was built.
 */
export type Materialize = (
  declaration: LoadedDeclaration,
  covered: SchemaMap,
  schemaName: string | undefined
) => Promise<{ desired?: DesiredSchema; refusals: string[]; notes: string[] }>

/** What a declaration counts on somebody else having created, and nobody has. */
export const unmetNeeds: (...args: Parameters<Materialize>) => string[] = (
  { schema, owners },
  covered,
  schemaName
) => {
  const existing = (table: string, column: string) =>
    coveredTable(covered, table, schemaName)?.get(column)
  const refusals: string[] = []
  for (const [logical, { columns, declareOnly }] of Object.entries(
    schema.tables
  )) {
    if (declareOnly) continue
    for (const [name, { computed }] of Object.entries(columns)) {
      if (computed !== true) continue
      const table = snakeCase(logical)
      const column = snakeCase(name)
      const found = existing(table, column)
      if (found?.generated) continue
      refusals.push(
        `${table}.${column} declares computed: true but ${found ? 'the column is writable' : 'no migration creates it'}. Create a generated column in a migration or provide a computed expression.`
      )
    }
  }
  for (const { table, column } of tableRequirements(schema.tables)) {
    if (existing(table, column)) continue
    refusals.push(
      `${owners?.[table] ?? TABLES_FILE} references ${table}.${column}, which neither it nor any migration creates.`
    )
  }
  return refusals
}

/** What `db generate` would write for a declaration, or why it won't. */
export interface DeclaredTablesPlan {
  /** Tables the declaration names. */
  tables: string[]
  /**
   * The migration bodies, one file each, in the order they apply: additions,
   * then drops. Empty when the migrations already cover the declaration, and
   * when a destructive change has not been approved.
   */
  bodies: string[]
  /** Why nothing can be written. When present, `body` is empty. */
  refusals: string[]
  /** Changes that lose data or break running code, which a person approves. */
  destructive: DestructiveChange[]
  /** What the migration changes about constraints that exist, and why: a stale check dropped, a changed bound. */
  notes?: string[]
  /** What to record when the recorded tables are not the declared ones, though nothing has to change. */
  staleRecord?: string
}

/**
 * Bring the declaration and the migrations into line.
 *
 * The same delta `generateMigrations` writes for every other source, with one
 * difference that matters: this one is the project's data, and a column or
 * table that left the declaration may be a slip of the keyboard. Additions are
 * written. A drop is written only when `allowDestructive` says a person
 * approved it, and each statement carries the destructive marker so `migrate`
 * asks again. Changing a type or a constraint on an existing column is refused
 * with the reason, and nothing is written.
 *
 * Whatever passes is rehearsed before it is handed back: applied on top of the
 * real migrations in a throwaway database and diffed again. That is the check
 * that catches what no comparison can see, such as sqlite refusing a
 * `CURRENT_TIMESTAMP` default on `ADD COLUMN`.
 */
export async function planDeclaredTables(
  target: PlanTarget,
  declaration: LoadedDeclaration | null,
  otherSources: SchemaSource[],
  options: { materialize: Materialize; allowDestructive?: boolean }
): Promise<DeclaredTablesPlan | null> {
  const owned = new Set<string>()
  const applied = target.live && { ...target.live, records: target.records }
  const lost =
    applied !== undefined && recordIsLost(target.migrationsDir, applied)
  const recorded = recordedDeclaredTables(target.migrationsDir, owned, applied)
  // An older file names tables that a missing one may have let go of.
  if (lost) recorded.clear()
  // No `db/tables.ts` and no wired addon owning tables is an empty declaration:
  // whatever the migrations recorded is dropped by an approved change, as when
  // a table leaves a declaration that exists. Only nothing recorded means
  // there is nothing to plan.
  if (!declaration) {
    if (recorded.size === 0) return null
    declaration = emptyDeclaration()
  }

  // The target may be older than the scratch server used for rehearsal.
  if (
    target.dialect === 'postgres' &&
    target.serverVersion &&
    Object.values(declaration.schema.tables).some((table) =>
      Object.values(table.columns).some((c) => c.computed && c.stored === false)
    )
  ) {
    const problem = postgresVirtualColumnProblem(await target.serverVersion())
    if (problem)
      return { tables: [], bodies: [], refusals: [problem], destructive: [] }
  }
  const schemaName = target.dialect === 'postgres' ? target.schema : undefined
  const columnIndexes = new Map<string, string[]>()
  const covered = await target.readSchema(columnIndexes)
  const tablesRenamed = applyTableRenames(
    declaration.renamedTables,
    covered,
    columnIndexes,
    schemaName,
    target.live && recorded,
    target.live?.history.some((sql) => declaredTablesIn(sql))
  )
  const renamed = applyRenames(
    declaration.renames,
    covered,
    columnIndexes,
    schemaName
  )
  const notes: string[] = [
    ...tablesRenamed.notes,
    ...(target.live ? [] : renamed.notes),
  ]
  const materialized = await options.materialize(
    declaration,
    covered,
    schemaName
  )
  const { desired, refusals } = materialized
  notes.push(...materialized.notes)
  refusals.push(...tablesRenamed.refusals, ...renamed.refusals)
  if (!desired) return { tables: [], bodies: [], refusals, destructive: [] }

  const tables = [...desired.tables.keys()]
  const shapes = splitStatements(desired.sql).map((statement) => ({
    statement,
    shape: statementShape(statement),
  }))
  for (const { statement, shape } of shapes) {
    if (shape.kind === 'other') {
      refusals.push(
        `${TABLES_FILE} may only create tables and indexes, because nothing else can be compared ` +
          `with what the migrations hold. Found: ${statement.split('\n')[0]}`
      )
    }
  }
  refusals.push(
    ...declareOnlyProblems(
      declaration.declareOnly,
      (table) => coveredTable(covered, table, schemaName),
      target.dialect
    )
  )
  if (declaresOnUpdate(declaration.declareOnly)) {
    refusals.push(
      ...declareOnlyOnUpdateProblems(
        declaration.declareOnly,
        await coveredUpdateRules(target)
      )
    )
  }

  const ownerOf = (table: string) => declaration.owners?.[table] ?? TABLES_FILE
  // The created and updated dates of the tables that back a collection: the
  // column a table has as its system date, not another spelling beside it.
  const collectionTables = new Set(declaration.collectionTables ?? [])
  const isSystemDate = (table: string, column: string): boolean => {
    const kind = collectionTimestampKind(column)
    const columns = desired.tables.get(table)
    return (
      kind !== undefined &&
      columns !== undefined &&
      findCollectionTimestamps(columns.keys())[kind] === column
    )
  }
  const isStamped = (table: string, column: string): boolean =>
    collectionTables.has(table) && isSystemDate(table, column)
  for (const source of otherSources) {
    for (const table of tables.filter((t) => source.desired.tables.has(t))) {
      refusals.push(
        `${ownerOf(table)} declares ${table}, which belongs to ${source.origin}. Pick another name.`
      )
    }
  }

  const compare = (against: SchemaMap) => {
    const compared = tables.flatMap((table) => {
      const actual = coveredTable(against, table, schemaName)
      return actual
        ? [
            refuseTableChanges(
              table,
              desired.tables.get(table)!,
              actual,
              target.migrationsDir,
              target.rootDir,
              ownerOf(table),
              target.dialect,
              (column) => isStamped(table, column)
            ),
          ]
        : []
    })
    return {
      refusals: compared.flatMap((c) => c.refusals),
      destructive: compared.flatMap((c) => c.destructive),
    }
  }
  const comparable = (against: SchemaMap): string[] => {
    const { refusals, destructive } = compare(against)
    return [...refusals, ...destructive.map((d) => d.what)]
  }

  const compared = compare(covered)
  refusals.push(...compared.refusals)
  const destructive: DestructiveChange[] = compared.destructive
  const declaredOnly = new Set(declaredTableNames(declaration).declareOnly)
  for (const table of recorded) {
    if (
      !desired.tables.has(table) &&
      !declaredOnly.has(table) &&
      !otherSources.some((source) => source.desired.tables.has(table)) &&
      coveredTable(covered, table, schemaName)
    ) {
      destructive.push({
        kind: 'dropTable',
        table,
        what: `DROP TABLE ${table}: its rows are lost`,
      })
    }
  }
  refusals.push(
    ...(await sqliteDropCascades(target, destructive, tablesRenamed.pending)),
    ...(target.live
      ? skippedRenames(
          [...tablesRenamed.unmatched, ...renamed.unmatched],
          destructive,
          lost
        )
      : [])
  )
  if (refusals.length > 0) return { tables, bodies: [], refusals, destructive }

  const { missingTables, missingColumns } = diffSchemas(
    desired.tables,
    covered,
    schemaName
  )
  const hidden = hiddenTables(target, missingTables, TABLES_FILE)
  if (hidden.length > 0) {
    return { tables, bodies: [], refusals: hidden, destructive }
  }
  const statements = tablesInSourceOrder(desired.sql, missingTables).map(
    (table) => tableCreationSql(desired.sql, table).join('\n\n')
  )

  const qualify = (table: string) =>
    schemaName
      ? `${quoteIdentifier(schemaName)}.${quoteIdentifier(table)}`
      : quoteIdentifier(table)

  const renameSql = await renameStatementsFor(
    target,
    { tables: tablesRenamed.pending, columns: renamed.pending },
    declaration,
    desired.sql,
    quoteIdentifier,
    qualify,
    schemaName
  )

  // One instant for the whole run, so created and updated dates backfill alike.
  const backfill = sqliteBackfillDefault()
  for (const { table, columns } of missingColumns) {
    const { columns: definitions, constraints } = tableDefinitions(
      desired.sql,
      table
    )
    for (const column of columns) {
      statements.push(
        `ALTER TABLE ${qualify(table)} ADD COLUMN ${addedColumn(target.dialect, definitions.get(column)!, isStamped(table, column), backfill)};`
      )
      for (const constraint of constraints.filter(
        (c) =>
          !isRowCheck(/^constraint\s+["`]([^"`]+)["`]/i.exec(c)?.[1] ?? '') &&
          c.includes(quoteIdentifier(column))
      )) {
        if (target.dialect === 'sqlite') {
          refusals.push(
            `${table}.${column} is new and part of a table-level constraint, which sqlite cannot add ` +
              `to a table that exists: ${constraint}. Declare the constraint on the column, or ` +
              `a person writes that migration in ${relative(target.rootDir, target.migrationsDir)}.`
          )
        } else {
          statements.push(`ALTER TABLE ${qualify(table)} ADD ${constraint};`)
        }
      }
    }
  }

  // Dropped last: what the additions above need is still there when they run.
  const droppedIndexes = new Set<string>()
  const drops = destructive.flatMap((change) => {
    const qualified = qualify(change.table)
    return change.kind === 'dropTable'
      ? [
          `${DESTRUCTIVE_MIGRATION_MARKER}${change.what}\nDROP TABLE ${qualified};`,
        ]
      : [
          dropColumnStatements(
            target.dialect,
            qualified,
            change.table,
            change.column!,
            change.what,
            columnIndexes,
            quoteIdentifier,
            droppedIndexes
          ).join('\n'),
        ]
  })

  // Probes run before any SQL in their file. A rule referencing a new
  // column needs that column to exist before its probe can run.
  const afterAdditions: string[] = []
  const validations: string[] = []
  const nextOwned = new Set<string>()
  // The new checks of a renamed column go in the file after the rename.
  const beforeRename = new Map<string, string[]>()
  // SQLite gets no generated CHECKs, so there is nothing to compare there.
  for (const table of target.dialect === 'sqlite' ? [] : tables) {
    const actual = coveredTable(covered, table, schemaName)
    const { columns: definitions, constraints } = tableDefinitions(
      desired.sql,
      table
    )
    // Row predicates can refer to several columns, including newly added ones.
    // Compare them once, after all ADD COLUMN statements.
    const rowChecks = (columns: Map<string, ColumnInfo>) => ({
      checks: [...columns.values()]
        .flatMap((c) => c.checks ?? [])
        .filter((c) => isRowCheck(c.name)),
    })
    const wanted = rowChecks(desired.tables.get(table)!)
    if (!actual) {
      for (const check of wanted.checks) nextOwned.add(`${table}.${check.name}`)
      continue
    }
    const previous =
      tablesRenamed.pending.find((r) => r.to === table)?.from ?? table
    const held = rowChecks(actual)
    // With the record lost, the shape of the name is what says it was generated.
    const managed = (name: string) => lost || owned.has(`${previous}.${name}`)
    const rows = planConstraints(table, table, wanted, held)
    for (const check of wanted.checks) {
      if (managed(check.name) || rows.add.some((a) => a.name === check.name))
        nextOwned.add(`${table}.${check.name}`)
    }
    rows.drop = rows.drop.filter((name) => {
      if (managed(name)) return true
      if (rows.add.some((a) => a.name === name))
        refusals.push(
          `${table}.${name} is a handwritten check. Change it in a migration before declaring a different predicate.`
        )
      return false
    })
    if (rows.add.length || rows.drop.length) {
      notes.push(...rows.reasons.map((reason) => `${table}: ${reason}`))
      const add = rows.add.map(({ name }) => {
        const expression = inlineCheckExpression(constraints.join(', '), name)
        if (!expression)
          throw new Error(`Missing CHECK expression for ${table}.${name}`)
        return { name, expression }
      })
      const target = missingColumns.some((missing) => missing.table === table)
        ? afterAdditions
        : statements
      const where = { schema: schemaName, table, qualified: qualify(table) }
      const changes = checkChangeStatements(
        where,
        { drop: rows.drop, add },
        quoteIdentifier
      )
      for (const change of changes) {
        // Release PostgreSQL's exclusive ADD lock before scanning existing rows.
        if (
          change.startsWith(
            `ALTER TABLE ${where.qualified} VALIDATE CONSTRAINT `
          )
        )
          validations.push(change)
        else target.push(change)
      }
    }
    const bounds = (c: ColumnInfo) => ({
      checks: c.checks?.filter((check) => !isRowCheck(check.name)),
    })
    for (const [column, info] of desired.tables.get(table)!) {
      const existing = actual.get(column)
      if (!existing) continue
      const plan = planConstraints(
        table,
        column,
        bounds(info),
        bounds(existing)
      )
      if (plan.drop.length + plan.add.length === 0) continue
      notes.push(...plan.reasons.map((r) => `${table}.${column}: ${r}`))

      const added = plan.add.map((check) => ({
        column,
        name: check.name,
        expression: inlineCheckExpression(
          definitions.get(column) ?? '',
          check.name
        ),
      }))
      const lost = added.find((check) => !check.expression)
      if (lost) {
        refusals.push(
          `${table}.${column}: ${lost.name} is not written inline on the column, so generate cannot lift its text.`
        )
        continue
      }

      const where = { schema: schemaName, table, qualified: qualify(table) }
      const add = added.map((a) => ({ ...a, expression: a.expression! }))
      const rename = renamed.pending.find(
        (r) => r.table === table && r.to === column
      )
      if (rename) {
        // The old bound goes in this file and the new one in the next, so rows
        // that break the new one would leave the column unbound. Ask them now,
        // under the old name, and a bound they break is refused before the old
        // one is gone.
        const probes = add.map((a) =>
          checkProbeLine({
            ...(schemaName ? { schema: schemaName } : {}),
            table,
            sql: checkProbeSql(
              where.qualified,
              a.expression
                .split(quoteIdentifier(column))
                .join(quoteIdentifier(rename.from))
            ),
          })
        )
        beforeRename.set(`${table}.${column}`, [
          ...probes,
          ...checkChangeStatements(
            where,
            { drop: plan.drop, add: [] },
            quoteIdentifier
          ),
        ])
        statements.push(
          ...checkChangeStatements(where, { drop: [], add }, quoteIdentifier)
        )
      } else {
        statements.push(
          ...checkChangeStatements(
            where,
            { drop: plan.drop, add },
            quoteIdentifier
          )
        )
      }
    }
  }
  const isNew = (existing: Set<string>, name: string) =>
    !renameSql.kept.has(name) &&
    (!existing.has(name) || renameSql.gone.has(name))
  // An index on a new table came with its `CREATE TABLE` above.
  const newIndexes = shapes.filter(
    ({ shape }) =>
      shape.kind === 'index' && !missingTables.includes(shape.table)
  )
  if (newIndexes.length > 0) {
    const existing = await coveredIndexes(target)
    for (const { statement, shape } of newIndexes) {
      if (
        shape.kind === 'index' &&
        isNew(existing, storedName(target.dialect, shape.name))
      ) {
        statements.push(statement)
      }
    }
  }
  // The same for a trigger, which a table created above already carries.
  const newTriggers = shapes.filter(
    ({ shape }) =>
      shape.kind === 'trigger' && !missingTables.includes(shape.table)
  )
  if (newTriggers.length > 0) {
    const { triggers } = await coveredUpdateRules(target)
    const existing = new Set(triggers.map((trigger) => trigger.name))
    for (const { statement, shape } of newTriggers) {
      if (shape.kind === 'trigger' && isNew(existing, shape.name)) {
        statements.push(statement)
      }
    }
  }
  // Every trigger calls the one shared function, so it goes in first.
  const sharedFunction = shapes.find(({ shape }) => shape.kind === 'function')
  if (
    sharedFunction &&
    statements.some((statement) => /^create\s+trigger\b/im.test(statement))
  ) {
    statements.unshift(sharedFunction.statement)
  }
  if (refusals.length > 0) return { tables, bodies: [], refusals, destructive }

  // One file per kind of change, in the order they can apply: a rename first
  // (nothing else names the old table or column by then), additions, drops last.
  const renames = [
    ...renameSql.tables,
    ...renamed.pending.flatMap(({ table, from, to }) => [
      ...(beforeRename.get(`${table}.${to}`) ?? []),
      `ALTER TABLE ${qualify(table)} RENAME COLUMN ${quoteIdentifier(from)} TO ${quoteIdentifier(to)};`,
    ]),
    ...renameSql.columns,
  ]
  const bodies = [renames, statements, afterAdditions, validations, drops]
    .filter((group) => group.length > 0)
    .map((group) => group.join('\n\n'))
  if (bodies.length && (owned.size || nextOwned.size)) {
    const last = bodies.length - 1
    bodies[last] = `${rowCheckMarker(nextOwned)}\n${bodies[last]}`
  }
  if (bodies.length === 0) {
    const stale =
      recorded.size !== tables.length || tables.some((t) => !recorded.has(t))
    // The checks too: this may be the only record there is from now on.
    const staleRecord = stale
      ? `${declaredTablesMarker(tables)}\n${rowCheckMarker(nextOwned)}\n`
      : undefined
    return { tables, bodies, refusals, destructive, notes, staleRecord }
  }

  const dropped = destructive.filter((d) => d.kind === 'dropTable')
  const mismatches = (after: SchemaMap): string[] => {
    const left = diffSchemas(desired.tables, after, schemaName)
    return [
      ...comparable(after),
      ...dropped
        .filter((d) => coveredTable(after, d.table, schemaName))
        .map((d) => `${d.table} is still there`),
      ...left.missingTables.map((t) => `${t} is still missing`),
      ...left.missingColumns.map((c) => `${c.table} still lacks ${c.columns}`),
    ].map(
      (problem) =>
        `The migration for ${TABLES_FILE} does not bring the schema into line: ${problem}.`
    )
  }
  const after = await target.rehearse(bodies)
  const rehearsal = after instanceof Map ? mismatches(after) : [after.problem]
  if (rehearsal.length > 0) {
    return { tables, bodies: [], refusals: rehearsal, destructive, notes }
  }
  // Rehearsed first, so what is asked for approval is what would be written.
  if (destructive.length > 0 && !options.allowDestructive) {
    return { tables, bodies: [], refusals, destructive, notes }
  }
  return { tables, bodies, refusals, destructive, notes }
}
