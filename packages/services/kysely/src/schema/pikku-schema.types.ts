import { sql, type CompiledQuery, type Kysely, type RawBuilder } from 'kysely'
import type { ColumnAnnotation, TablesDeclaration } from '@pikku/core/db'

/**
 * One DDL statement, bound to a database.
 *
 * Bound rather than free-standing because the same declaration serves two
 * purposes that need the same object: applied to a throwaway database it yields
 * the schema to introspect, and compiled against a dialect it yields the SQL a
 * migration is written from.
 */
export interface SchemaStatement {
  execute(): Promise<unknown>
  compile(): CompiledQuery
}

/**
 * Binds a statement to a database. Returns `undefined` when the statement has
 * nothing to do on that engine, such as a Postgres trigger function on SQLite.
 */
export type SchemaStatementFactory = (
  db: Kysely<any>,
  types: RequiredTypes,
  ctx: SchemaContext
) => SchemaStatement | undefined

/**
 * What a statement needs to know about the schema its DDL lands in.
 *
 * Only raw SQL needs this. The schema builder learns the schema from the
 * connection — `withSchema('app')` qualifies every table it names, foreign key
 * targets included — but a raw fragment is passed through verbatim, so a
 * statement that spells its own SQL has to spell the qualifier too.
 */
export interface SchemaContext {
  /**
   * A table as the surrounding DDL addresses it: `"app"."credentials"` on a
   * schema-bound connection, `"credentials"` otherwise.
   *
   * Takes the physical name, not the camelCase one the schema builder accepts.
   * Raw SQL does not go through `CamelCasePlugin`, so it is already written in
   * physical names throughout and this is no exception.
   */
  table: (name: string) => RawBuilder<unknown>
}

/**
 * A `SchemaContext` qualifying every table into `schema`.
 *
 * Identifiers are quoted rather than interpolated bare so a schema named after
 * a reserved word still compiles.
 */
export const schemaContext = (schema: string | undefined): SchemaContext => ({
  table: (table) => sql.raw(schema ? `"${schema}"."${table}"` : `"${table}"`),
})

/**
 * The physical types of the columns named in `requires`, keyed `table.column`.
 *
 * Introspected from the database the schemas are being applied to, because a
 * foreign key column has to be declared with the type of the column it points
 * at and that column belongs to somebody else.
 */
export type RequiredTypes = Record<string, string>

/**
 * The tables one part of the pikku runtime needs, declared rather than created.
 *
 * `name` labels the generated migration and the drift report, so it is part of
 * the contract — changing it orphans the migration that was written under the
 * old one.
 */
export interface PikkuSchema {
  name: string
  /** The tables, as a plain declaration `compileTables` turns into DDL. */
  tables: TablesDeclaration
  /**
   * DDL the declaration cannot express, run after its tables and indexes — an
   * index over an expression, say.
   */
  extraStatements?: SchemaStatementFactory[]
  /**
   * Who creates the tables `tables` references outside itself, named in the
   * refusal when one is missing. The requirements themselves are read off the
   * declaration.
   */
  foreignOwner?: string
  /**
   * Columns `extraStatements` reference but this schema does not create. The
   * declaration's own are inferred and do not belong here.
   *
   * Declared rather than discovered so the failure arrives as a sentence naming
   * what is missing and who owns it, instead of a foreign key error from the
   * database — or, worse, a stub table conjured up to make the error go away.
   */
  requires?: SchemaRequirement[]
  /**
   * The singleton services whose `init()` requires these tables, or absent for
   * a schema every project needs.
   *
   * Named as services rather than as wirings because a service is what the
   * tables actually belong to: one `requirePikkuSchema` call site per service,
   * and `pikku db generate` writes the schema for a project whose functions
   * reach any of them. A wiring is a poor proxy — a project can construct
   * `KyselyWorkflowService` and wire no workflows at all.
   *
   * Absent means unconditional. `secrets` is on every project and the session
   * and deployment stores are reached by generated code rather than by
   * functions, so nothing a project writes implies them and their absence
   * cannot be inferred.
   *
   * Under-naming is safe now that the runtime creates nothing: a schema left
   * out of the migration is a sentence at startup, not a table conjured behind
   * your back. Over-naming costs an unused table. Prefer over-naming.
   */
  ownedBy?: string[]
}

/**
 * A column another source owns, which one of these schemas depends on.
 *
 * Named down to the column, not just the table, because that is the granularity
 * the dependency actually has: a foreign key needs the referenced column to
 * exist *and* needs its type in order to declare a matching one.
 *
 * `owner` is carried in the declaration rather than composed into the error at
 * the point it is thrown, so adding a second prerequisite cannot leave behind a
 * message that still names the first one's owner.
 */
export interface SchemaRequirement {
  table: string
  column: string
  owner: string
}

/**
 * Wrap a raw SQL fragment as a statement.
 *
 * For the DDL kysely's schema builder cannot express — a unique index over an
 * expression, say. Raw SQL is *not* rewritten by `withSchema`, so a fragment
 * naming a table unqualified resolves against the connection's search path
 * rather than the schema the rest of the declaration lands in. Take the
 * function form and name tables through `ctx.table` to stay with them; the
 * bare-fragment form is for SQL that names no table at all.
 */
export function rawStatement(
  fragment: RawBuilder<unknown>
): SchemaStatementFactory
export function rawStatement(
  build: (ctx: SchemaContext) => RawBuilder<unknown>
): SchemaStatementFactory
export function rawStatement(
  source: RawBuilder<unknown> | ((ctx: SchemaContext) => RawBuilder<unknown>)
): SchemaStatementFactory {
  return (db, _types, ctx) => {
    const fragment = typeof source === 'function' ? source(ctx) : source
    return {
      execute: () => fragment.execute(db),
      compile: () => fragment.compile(db),
    }
  }
}

/**
 * What the secret and credential services keep in `ciphertext` and
 * `wrapped_dek`: the output of their own envelope encryption, already opaque
 * when it reaches the row.
 *
 * `secret`, so no function can hand the row back to a caller. `plain` is the
 * honest form: `wrapped` would tell the column encryption plugin to decrypt
 * these values on read and refuse the service's own writes, and none of the
 * forms means "ciphertext produced by another layer".
 */
export const ENVELOPE_CIPHERTEXT: ColumnAnnotation = {
  security: 'secret',
  form: 'plain',
  description:
    "Sealed by the service's own envelope encryption; the column plugin must not wrap it again.",
}
