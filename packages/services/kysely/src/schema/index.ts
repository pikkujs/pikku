import { messagingSchema } from './messaging.schema.js'
export { messagingSchema }
import { CamelCasePlugin, sql, type Kysely } from 'kysely'
import type { TablesDeclaration } from '@pikku/core/db'
import {
  mysqlCheckSupport,
  postgresVirtualColumnProblem,
} from './server-capabilities.js'
import {
  isPostgres,
  compileTables,
  tableRequirements,
} from './compile-tables.js'
import {
  schemaContext,
  type PikkuSchema,
  type RequiredTypes,
  type SchemaContext,
  type SchemaRequirement,
  type SchemaStatementFactory,
} from './pikku-schema.types.js'
import { agentSchema } from './agent.schema.js'
import { aiGatewaySchema, aiGatewayUsageSchema } from './ai-gateway.schema.js'
import { analyticsSchema } from './analytics.schema.js'
import { auditSchema } from './audit.schema.js'
import { channelSchema } from './channel.schema.js'
import { credentialSchema } from './credential.schema.js'
import { deploymentSchema } from './deployment.schema.js'
import { scopeSchema } from './scope.schema.js'
import { flagSchema } from './flag.schema.js'
import { triggerSourceSchema } from './trigger-source.schema.js'
import { runtimeStatusSchema } from './runtime-status.schema.js'
import { incomingWebhookSchema } from './incoming-webhook.schema.js'
import { keySchema } from './key.schema.js'
import { leaseSchema } from './lease.schema.js'
import { rateLimitSchema } from './rate-limit.schema.js'
import { cacheSchema } from './cache.schema.js'
import { incidentsSchema } from './incidents.schema.js'
import { attentionSchema } from './attention.schema.js'
import { secretSchema } from './secret.schema.js'
import { sessionSchema } from './session.schema.js'
import { webhookSchema } from './webhook.schema.js'
import { workflowSchema } from './workflow.schema.js'
import { workflowStorageSchema } from './workflow-storage.schema.js'
import { virtualUserSchema } from './virtual-user.schema.js'
import { virtualUserScheduleSchema } from './virtual-user-schedule.schema.js'

export {
  checkName,
  compileTables,
  tableRequirements,
} from './compile-tables.js'

export type {
  PikkuSchema,
  RequiredTypes,
  SchemaRequirement,
} from './pikku-schema.types.js'

/** A schema's DDL: its tables, then their indexes, then its extra statements. */
const statementsOf = (schema: PikkuSchema): SchemaStatementFactory[] => [
  ...compileTables(schema.tables),
  ...(schema.extraStatements ?? []),
]

/** What a schema needs created first: inferred from its tables, plus any it states. */
const requirementsOf = (schema: PikkuSchema): SchemaRequirement[] => [
  ...tableRequirements(schema.tables, schema.foreignOwner),
  ...(schema.requires ?? []),
]

/**
 * Re-point the schemas that reference Better Auth's `user` table at the table
 * the project actually maps that model to.
 *
 * Better Auth's `user.modelName` decides the physical name: an app on a legacy
 * `users` table has no `user` for the declaration to point at, so the scope
 * schema read as unmet and was silently left out. Rewriting the declaration's
 * references moves the inferred requirement, the column type lookup and every
 * foreign key target together.
 */
export const withUserTable = (
  schemas: PikkuSchema[],
  userTable: string
): PikkuSchema[] => {
  if (userTable === 'user') return schemas
  return schemas.map((schema) => ({
    ...schema,
    tables: Object.fromEntries(
      Object.entries(schema.tables).map(([table, declaration]) => [
        table,
        {
          ...declaration,
          columns: Object.fromEntries(
            Object.entries(declaration.columns).map(([name, column]) => [
              name,
              column.references?.startsWith('user.')
                ? {
                    ...column,
                    references: `${userTable}.${column.references.slice(5)}`,
                  }
                : column,
            ])
          ),
        },
      ])
    ) as TablesDeclaration,
  }))
}

/**
 * Every table any part of the pikku runtime can need, in dependency order.
 *
 * Order is load-bearing, not cosmetic: `scope` has foreign keys onto Better
 * Auth's `user`, and the tables within each schema reference each other. Sort
 * this list alphabetically and it stops applying.
 *
 * `audit` and `virtualUser` are in the list now. They used to be left out and
 * created by their own services at boot, which was the only way they ever came
 * into existence — so with the runtime no longer creating anything, leaving
 * them out would mean a wired audit sink starting up against a table that
 * nothing writes a migration for. Both are gated by `ownedBy`, so a project
 * that wires neither still carries neither.
 */
export const pikkuSchemas: PikkuSchema[] = [
  channelSchema,
  sessionSchema,
  secretSchema,
  credentialSchema,
  deploymentSchema,
  webhookSchema,
  incomingWebhookSchema,
  workflowSchema,
  workflowStorageSchema,
  agentSchema,
  aiGatewaySchema,
  aiGatewayUsageSchema,
  scopeSchema,
  flagSchema,
  triggerSourceSchema,
  runtimeStatusSchema,
  leaseSchema,
  rateLimitSchema,
  cacheSchema,
  auditSchema,
  analyticsSchema,
  virtualUserSchema,
  virtualUserScheduleSchema,
  keySchema,
  incidentsSchema,
  messagingSchema,
  attentionSchema,
]

export { agentSchema } from './agent.schema.js'
export { aiGatewaySchema, aiGatewayUsageSchema }
export { analyticsSchema } from './analytics.schema.js'
export { incidentsSchema } from './incidents.schema.js'
export { attentionSchema } from './attention.schema.js'
export { auditSchema } from './audit.schema.js'
export { channelSchema } from './channel.schema.js'
export { credentialSchema } from './credential.schema.js'
export { deploymentSchema } from './deployment.schema.js'
export { flagSchema } from './flag.schema.js'
export { keySchema } from './key.schema.js'
export { leaseSchema } from './lease.schema.js'
export { rateLimitSchema } from './rate-limit.schema.js'
export { cacheSchema } from './cache.schema.js'
export { triggerSourceSchema } from './trigger-source.schema.js'
export { runtimeStatusSchema } from './runtime-status.schema.js'
export { incomingWebhookSchema } from './incoming-webhook.schema.js'
export { scopeSchema } from './scope.schema.js'
export { secretSchema } from './secret.schema.js'
export { sessionSchema } from './session.schema.js'
export { virtualUserSchema } from './virtual-user.schema.js'
export { virtualUserScheduleSchema } from './virtual-user-schedule.schema.js'
export { webhookSchema } from './webhook.schema.js'
export { workflowSchema } from './workflow.schema.js'
export { workflowStorageSchema } from './workflow-storage.schema.js'

/**
 * The schemas a project needs, given the services its code actually reaches.
 *
 * `services` is the inspector's `requiredServices` — the same set that drives
 * service tree-shaking, so a schema is written for exactly the projects whose
 * functions, middleware or wirings reach the service that owns its tables.
 *
 * The gate is one-sided: a schema declaring no `ownedBy` is always in, because
 * nothing a project writes implies it and leaving it out would be a guess.
 */
export const requiredPikkuSchemas = (
  services: ReadonlySet<string>
): PikkuSchema[] =>
  pikkuSchemas.filter(
    (schema) =>
      !schema.ownedBy || schema.ownedBy.some((name) => services.has(name))
  )

/**
 * Bind a declaration to a database.
 *
 * The plugin is applied here rather than trusted to the caller. Declarations
 * name tables and columns the way the rest of the codebase queries them
 * (`agentThreads.resourceId`), and it is `CamelCasePlugin` that turns those into
 * the physical `agent_threads.resource_id`. Without it the same declaration
 * silently creates quoted camelCase tables that nothing can read.
 */
const bind = (db: Kysely<any>) => db.withPlugin(new CamelCasePlugin())

/**
 * The schema a connection is bound to, or `undefined` for one that is not.
 *
 * Read back out of compiled DDL rather than off the connection, because kysely
 * keeps the `withSchema(...)` setting inside its executor and exposes no way to
 * ask. Compiling a throwaway `create table` is the same trick `declaredTables`
 * uses on the real statements, against the same regex — nothing is executed and
 * the probe never leaves this function.
 *
 * Derived rather than passed in so that raw statements follow whatever
 * connection they are handed. A caller that had to remember to say the schema
 * twice would eventually say it once.
 */
const probe = (db: Kysely<any>): string =>
  db.schema.createTable('pikkuSchemaProbe').addColumn('id', 'text').compile()
    .sql

/**
 * The context for statements compiled against `db`, matching its binding and
 * its dialect — MySQL is recognised by the backtick it quotes with.
 */
const contextFor = (db: Kysely<any>): SchemaContext => {
  const sql = probe(db)
  return schemaContext(CREATE_TABLE.exec(sql)?.[1], {
    mysql: sql.includes('`'),
  })
}

/**
 * A MySQL column's full declared type — `varchar(36)`, not the `varchar` the
 * introspector reports. The length is part of the type a foreign key has to
 * match, and a bare `varchar` is not a type MySQL accepts.
 */
const mysqlColumnType = async (
  db: Kysely<any>,
  table: string,
  column: string
): Promise<string> => {
  const { rows } = await sql<{ type: string }>`
    select column_type as type from information_schema.columns
    where table_schema = database() and table_name = ${table} and column_name = ${column}
  `.execute(db)
  return rows[0]!.type
}

export interface UnmetRequirement {
  schema: PikkuSchema
  requirement: SchemaRequirement
}

/**
 * Look up every prerequisite in `db`, reporting the gaps and the types found.
 *
 * Both halves come from one introspection because they are one question. The
 * gaps say whether a schema can be applied at all; the types say how — a
 * foreign key onto a `uuid` primary key has to be declared `uuid`, and guessing
 * `text` produces DDL the database refuses.
 *
 * Introspection returns physical names, so `requires` is written in physical
 * names too — this is the one place in the declaration that is not camelCase.
 */
export const resolveRequirements = async (
  db: Kysely<any>,
  schemas: PikkuSchema[] = pikkuSchemas
): Promise<{ types: RequiredTypes; unmet: UnmetRequirement[] }> => {
  const tables = new Map(
    (await bind(db).introspection.getTables()).map((table) => [
      table.name,
      table,
    ])
  )

  const mysql = contextFor(bind(db)).mysql
  const types: RequiredTypes = {}
  const unmet: UnmetRequirement[] = []
  for (const schema of schemas) {
    for (const requirement of requirementsOf(schema)) {
      const column = tables
        .get(requirement.table)
        ?.columns.find((c) => c.name === requirement.column)
      if (!column) {
        unmet.push({ schema, requirement })
      } else {
        types[`${requirement.table}.${requirement.column}`] = mysql
          ? await mysqlColumnType(db, requirement.table, requirement.column)
          : column.dataType
      }
    }
  }
  return { types, unmet }
}

/**
 * The prerequisites `db` does not satisfy, as a list rather than a throw.
 *
 * Separate from `applyPikkuSchemas` because the two callers want opposite
 * things from the same answer: a service booting cannot proceed without its
 * tables, while a tool asking what a project's schema *would* be needs to
 * describe the gap rather than die on it.
 */
export const unsatisfiedRequirements = async (
  db: Kysely<any>,
  schemas: PikkuSchema[] = pikkuSchemas
): Promise<UnmetRequirement[]> => (await resolveRequirements(db, schemas)).unmet

/**
 * Create the tables, in order, on a database that has whatever they require.
 *
 * Prerequisites are checked before anything is created, so a project missing
 * one is told which schema wanted what — rather than being handed a foreign key
 * error, or a half-applied database to clean up.
 *
 * The statements then run in one transaction, so the same promise holds for a
 * failure the check cannot foresee: a statement that dies mid-list takes the
 * ones before it with it. On an engine without transactional DDL the rollback
 * is the engine's to give, not ours.
 *
 * Every statement is built before any runs, so one its factory refuses (a
 * partial index on MySQL, say) stops the whole list with nothing applied,
 * where MySQL's implicit DDL commit would otherwise keep the tables before it.
 */
export const applyPikkuSchemas = async (
  db: Kysely<any>,
  schemas: PikkuSchema[] = pikkuSchemas
): Promise<void> => {
  const { types, unmet } = await resolveRequirements(db, schemas)
  if (unmet.length > 0) {
    throw new Error(
      unmet
        .map(
          ({ schema, requirement }) =>
            `The '${schema.name}' schema requires '${requirement.table}.${requirement.column}', which nothing has created. ` +
            `${requirement.owner} owns it — apply its schema first.`
        )
        .join('\n')
    )
  }

  await db.transaction().execute(async (trx) => {
    const bound = bind(trx)
    const ctx = contextFor(bound)
    const tables = schemas
      .flatMap((schema) => Object.values(schema.tables))
      .filter((table) => !table.declareOnly)
    if (
      ctx.mysql &&
      tables.some(
        (table) =>
          Object.keys(table.checks ?? {}).length ||
          Object.values(table.columns).some((c) => c.check)
      )
    ) {
      const { rows } = await sql<{ v: string }>`select version() as v`.execute(
        trx
      )
      if (mysqlCheckSupport(rows[0]?.v ?? '') !== 'ok')
        throw new Error(
          'Custom checks require MySQL 8.0.16 or later with CHECK enforcement.'
        )
    }
    if (
      tables.some((table) =>
        Object.values(table.columns).some(
          (c) => c.computed && c.stored === false
        )
      ) &&
      isPostgres(bound)
    ) {
      const { rows } = await sql<{
        v: string
      }>`select current_setting('server_version_num') as v`.execute(trx)
      const problem = postgresVirtualColumnProblem(rows[0]?.v ?? '')
      if (problem) throw new Error(problem)
    }
    const queries = schemas.flatMap((schema) =>
      statementsOf(schema).flatMap((statement) => {
        const query = statement(bound, types, ctx)
        return query ? [{ schema, query }] : []
      })
    )
    for (const { schema, query } of queries) {
      try {
        await query.execute()
      } catch (error) {
        throw explain(error, query.compile().sql, schema)
      }
    }
  })
}

/** `references "app"."workflow_runs"` — a foreign key onto a qualified table. */
const QUALIFIED_REFERENCE = /references "[^"]+"\."[^"]+"/i

/**
 * sqlite's own words for "you put a dot where a table name goes".
 *
 * Matched rather than a driver's `code`, because every sqlite binding
 * (better-sqlite3, node:sqlite, bun:sqlite, libsql) passes the engine's message
 * through verbatim while disagreeing about how to label it. Postgres phrases the
 * same class of error the other way round — `syntax error at or near "."` — so
 * this cannot fire on it.
 */
const SQLITE_REJECTED_QUALIFIER = /near "\.":\s*syntax error/i

/**
 * Say what a schema-bound connection did to the DDL, when that is what failed.
 *
 * `withSchema(...)` qualifies foreign key targets along with everything else.
 * Postgres needs that — an unqualified reference resolves against `search_path`,
 * which a schema-bound connection does not control — and sqlite refuses it: a
 * `REFERENCES` clause there takes a bare table name, because a foreign key can
 * only point inside the same database, so there is no qualifier to give. One
 * declaration cannot spell both, and what the engine says about it is
 * `near ".": syntax error`, which names neither the schema nor the cause.
 *
 * Gated on sqlite's exact phrasing as well as the SQL. Postgres compiles the
 * same qualified reference legitimately, and can raise a syntax error of its own
 * on this DDL — a column type resolved from `requires` goes in verbatim — so a
 * looser `/syntax error/` would answer for postgres in sqlite's name.
 */
const explain = (error: unknown, sql: string, schema: PikkuSchema): unknown => {
  const message = error instanceof Error ? error.message : String(error)
  if (
    !QUALIFIED_REFERENCE.test(sql) ||
    !SQLITE_REJECTED_QUALIFIER.test(message)
  ) {
    return error
  }
  return new Error(
    `The '${schema.name}' schema has a foreign key, and this connection is bound to a schema, ` +
      `so it compiled to a qualified 'references "schema"."table"' that the database rejected. ` +
      'sqlite is the engine that does this: its REFERENCES clause takes a bare table name. ' +
      'Use a connection without withSchema(...) there — sqlite has one schema to be in — ' +
      'or write the schema down as a migration with `pikku db generate` and apply it yourself. ' +
      `The database said: ${message}`,
    { cause: error }
  )
}

/** A table a schema creates, as the DDL addresses it. */
export interface DeclaredTable {
  /** Present when the connection is `withSchema(...)`-bound. */
  schema?: string
  name: string
}

/** How a table reads in an error message: qualified only when it is. */
const displayName = (table: DeclaredTable): string =>
  table.schema ? `${table.schema}.${table.name}` : table.name

/**
 * `create table "workflow_runs"` and `create table "app"."workflow_runs"`.
 *
 * The schema half is optional and the table is always the LAST quoted
 * identifier — matching the first one instead reads a `withSchema('app')`
 * connection's DDL as a table called `app`, which is no table at all.
 */
const CREATE_TABLE =
  /^\s*create table (?:if not exists\s+)?(?:["`]([^"`]+)["`]\.)?["`]([^"`]+)["`]/i

/**
 * The tables a schema creates, read back out of its own compiled SQL.
 *
 * Derived rather than declared alongside the statements, because a hand-kept
 * list of names is a second source of truth: rename a table in a statement and
 * the list keeps answering for the old one.
 *
 * Compiled against `db` rather than in the abstract, so the answer carries the
 * schema the DDL will actually target — the same binding the lookup has to use.
 */
export const declaredTables = (
  schema: PikkuSchema,
  db: Kysely<any>
): DeclaredTable[] => {
  const bound = bind(db)
  const ctx = contextFor(bound)
  const tables: DeclaredTable[] = []
  for (const statement of statementsOf(schema)) {
    const match = CREATE_TABLE.exec(
      statement(bound, {}, ctx)?.compile().sql ?? ''
    )
    if (match) tables.push({ schema: match[1], name: match[2]! })
  }
  return tables
}

/**
 * What `db` already has, indexed both ways.
 *
 * Introspection reports every schema it can see, so the bare name alone cannot
 * answer the question: a `workflow_runs` in some other schema is not the one a
 * `withSchema('app')` connection reads or writes. Qualified declarations are
 * matched on the pair. Unqualified DDL resolves against the connection's
 * search_path, which is not knowable from here, so it falls back to the name.
 */
interface ExistingTables {
  qualified: Set<string>
  bare: Set<string>
  /** Whether this engine reports schemas at all. */
  schemaAware: boolean
}

const tablesOf = async (db: Kysely<any>): Promise<ExistingTables> => {
  const tables = await bind(db).introspection.getTables()
  return {
    qualified: new Set(
      tables
        .filter((table) => table.schema)
        .map((table) => `${table.schema}.${table.name}`)
    ),
    bare: new Set(tables.map((table) => table.name)),
    schemaAware: tables.some((table) => table.schema !== undefined),
  }
}

/**
 * Qualified declarations match on the pair — but only where that pair means
 * something.
 *
 * `TableMetadata.schema` is optional, and sqlite and mysql leave it unset:
 * sqlite has one schema to be in, and mysql calls the thing a database. A
 * `withSchema('main')` connection there declares `main.workflow_runs` while
 * introspection can only offer `workflow_runs`, and holding out for the pair
 * would read every existing table as missing — the same false negative this
 * whole function exists to fix, arrived at from the other side. So when the
 * engine reports no schemas, the bare name is the only name there is.
 */
const isPresent = (existing: ExistingTables, table: DeclaredTable): boolean =>
  table.schema && existing.schemaAware
    ? existing.qualified.has(`${table.schema}.${table.name}`)
    : existing.bare.has(table.name)

/**
 * Whether every table of one schema is already there, for a service whose
 * tables are optional: it uses them once a migration has created them, and
 * runs without them until then.
 */
export const hasPikkuSchema = async (
  db: Kysely<any>,
  schema: PikkuSchema
): Promise<boolean> => {
  const existing = await tablesOf(db)
  return declaredTables(schema, db).every((table) => isPresent(existing, table))
}

/**
 * Refuse to start unless one schema's tables are already there.
 *
 * What a service calls at boot, and it never issues DDL. The runtime is not an
 * author of the schema: `pikku db generate` writes the declaration down as a
 * migration and `pikku db migrate` applies it, and those two are the only way
 * these tables come into existence. A service that finds them missing says so
 * and stops.
 *
 * This is the whole point of gating what `db generate` writes. While boot could
 * still create, a schema that generation left out was created silently at
 * startup instead — two authorities over one set of tables, which is the
 * condition all of this exists to end. With creation gone, a schema generation
 * missed is a sentence at startup naming the command that fixes it.
 *
 * Half-present is not a distinct case any more. Every missing table is reported
 * the same way, because the remedy is the same one either way.
 */
export const requirePikkuSchema = async (
  db: Kysely<any>,
  schema: PikkuSchema
): Promise<void> => {
  const existing = await tablesOf(db)
  const declared = declaredTables(schema, db)
  const missing = declared.filter((table) => !isPresent(existing, table))

  if (missing.length === 0) return

  const present = declared.filter((table) => isPresent(existing, table))
  throw new Error(
    `The '${schema.name}' schema is not in this database: ${missing.map(displayName).join(', ')} missing` +
      (present.length > 0
        ? `, ${present.map(displayName).join(', ')} already there`
        : '') +
      '. The runtime does not create these — run `pikku db generate` to write the ' +
      'migration, then `pikku db migrate` to apply it.'
  )
}

/**
 * Render the declaration as SQL for the dialect `db` was built with.
 *
 * `types` comes from `resolveRequirements` against the database the migration
 * is being written for. Omit it and foreign keys onto another source's columns
 * compile as `text`, which is a shape, not a migration.
 *
 * `schema` qualifies every table the migration creates, for a project that
 * keeps the runtime tables somewhere other than the default search path. It is
 * applied here and not to `db` itself because the caller's connection is a
 * throwaway the declaration was just *applied* to, in whatever schema that
 * database actually has — qualifying that would create tables in a schema the
 * scratch database has never heard of. Only the rendered SQL is bound.
 */
export const compilePikkuSchemas = (
  db: Kysely<any>,
  schemas: PikkuSchema[] = pikkuSchemas,
  types: RequiredTypes = {},
  schemaName?: string
): string => {
  const bound = schemaName ? bind(db).withSchema(schemaName) : bind(db)
  const ctx = contextFor(bound)
  return schemas
    .flatMap((schema) =>
      statementsOf(schema).flatMap((statement) => {
        const query = statement(bound, types, ctx)
        return query ? [`${query.compile().sql};`] : []
      })
    )
    .join('\n\n')
}
