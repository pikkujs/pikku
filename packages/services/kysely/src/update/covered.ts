import type {
  DestructiveChange,
  TableRename,
  UpdateRules,
} from './declaration.js'
import type { PlanTarget } from './plan-target.js'

// ─── The project's own declared tables ───────────────────────────────────────

/** Every index the migrations define, by name. */
export async function coveredIndexes(target: PlanTarget): Promise<Set<string>> {
  const names = (rows: unknown[], key: string) =>
    new Set(
      (rows as Record<string, string>[]).map((row) => row[key]!.toLowerCase())
    )
  switch (target.dialect) {
    case 'sqlite':
      return target.readSqlite((db) =>
        names(
          db
            .prepare(`select name from sqlite_master where type = 'index'`)
            .all(),
          'name'
        )
      )
    case 'postgres':
      return target.readPostgres(async (client) => {
        const { rows } = await client.query(
          `select indexname as name from pg_indexes
           where schemaname not in ('pg_catalog', 'information_schema')
             and ($1::text is null or schemaname = $1)`,
          [target.schema ?? null]
        )
        return names(rows, 'name')
      })
  }
}

export async function coveredUpdateRules(
  target: PlanTarget
): Promise<UpdateRules> {
  const lower = (value: unknown) => String(value).toLowerCase()
  switch (target.dialect) {
    case 'sqlite':
      return target.readSqlite((db) => {
        const rows = db
          .prepare(
            `select name, tbl_name as tbl, sql from sqlite_master where type = 'trigger'`
          )
          .all() as { name: string; tbl: string; sql: string }[]
        return {
          triggers: rows.map((row) => ({
            name: lower(row.name),
            table: lower(row.tbl),
            definition: row.sql,
          })),
        }
      })
    case 'postgres':
      return target.readPostgres(async (client) => {
        const { rows } = await client.query(
          `select t.tgname as name, c.relname as tbl, pg_get_triggerdef(t.oid) as def
           from pg_trigger t join pg_class c on c.oid = t.tgrelid
           where not t.tgisinternal
             and ($1::text is null or c.relnamespace = to_regnamespace(quote_ident($1)))`,
          [target.schema ?? null]
        )
        return {
          triggers: (rows as { name: string; tbl: string; def: string }[]).map(
            (row) => ({
              name: lower(row.name),
              table: lower(row.tbl),
              definition: row.def,
            })
          ),
        }
      })
  }
}

/** The names of every foreign key constraint the migrations create. SQLite does not name them. */
export async function coveredForeignKeyNames(
  target: PlanTarget
): Promise<Set<string>> {
  if (target.dialect === 'sqlite') return new Set()
  return target.readPostgres(async (client) => {
    const { rows } = await client.query(
      `select conname as name from pg_constraint where contype = 'f'`
    )
    return new Set(
      (rows as { name: string }[]).map((row) => row.name.toLowerCase())
    )
  })
}

/**
 * The named NOT NULL constraints each table holds after the migrations, by table
 * and column. Postgres 18 stores them as named constraints; older servers have
 * none, so this is empty. Read per table, because the same name can belong to
 * different tables (`a_b(c)` and `a(b_c)` both hold `a_b_c_not_null`).
 */
export async function coveredNotNulls(
  target: PlanTarget
): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>()
  if (target.dialect !== 'postgres') return out
  return target.readPostgres(async (client) => {
    const { rows } = await client.query(
      `select c.relname as "table", a.attname as "column", k.conname as name
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
       where k.contype = 'n'`
    )
    for (const row of rows as {
      table: string
      column: string
      name: string
    }[]) {
      const columns = out.get(row.table) ?? new Map<string, string>()
      columns.set(row.column, row.name)
      out.set(row.table, columns)
    }
    return out
  })
}

/**
 * Why a missing table is not created: the connection already sees one of that
 * name in another schema, and a new empty one would hide it and its rows.
 * A configured schema says where the tables belong, so there it is not asked.
 */
export const hiddenTables = (
  target: PlanTarget,
  missing: string[],
  owner: string
): string[] =>
  target.live?.schemaConfigured
    ? []
    : missing.flatMap((table) => {
        const schema = target.live?.elsewhere.get(table)
        return schema
          ? [
              `${owner} declares ${table}, and the database has it in the schema ${schema}, not in ${target.live!.currentSchema}. ` +
                `Set db.schema to '${schema}', so an empty one is not created in front of it.`,
            ]
          : []
      })

/**
 * Why a table cannot be dropped on SQLite while another still points at it.
 * Postgres refuses that itself. SQLite empties the table first, and the emptying
 * cascades: the rows of the other table go too, and nobody was asked about them.
 */
export async function sqliteDropCascades(
  target: PlanTarget,
  destructive: DestructiveChange[],
  /** Still to be made, so the links read here are of the old names. */
  renamed: TableRename[]
): Promise<string[]> {
  const dropped = destructive.flatMap((d) =>
    d.kind === 'dropTable' ? [d.table] : []
  )
  // Columns go before tables, and take their foreign key with them.
  const goes = (child: string, column: string) => {
    const table = renamed.find((r) => r.from === child)?.to ?? child
    return destructive.some((d) => d.table === table && d.column === column)
  }
  if (target.dialect !== 'sqlite' || dropped.length === 0) return []
  return target.readSqlite((db) => {
    const links = db
      .prepare(
        `select m.name as child, f."from" as key, lower(f."table") as parent
         from sqlite_master m, pragma_foreign_key_list(m.name) f
         where m.type = 'table'`
      )
      .all() as { child: string; key: string; parent: string }[]
    return links
      .filter(
        ({ child, key, parent }) =>
          dropped.includes(parent) &&
          !dropped.includes(child.toLowerCase()) &&
          !goes(child, key)
      )
      .map(
        ({ child, key, parent }) =>
          `${parent} is no longer declared, but ${child}.${key} still has a foreign key to it, so dropping it could take rows of ${child} with it. ` +
          `Keep ${parent} declared, or drop ${child}.${key} too.`
      )
  })
}
