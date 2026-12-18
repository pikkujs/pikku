import { tableDefinitions } from '@pikku/migrator-sql'
import type {
  DbIntrospector,
  ColumnInfo,
  ForeignKeyInfo,
  EnumInfo,
} from '../db-introspector.js'
import { MIGRATION_TRACKING_TABLE } from '@pikku/migrator-sql'
import type { SyncSqliteDatabase } from '@pikku/migrator-sql/sqlite'
import { parseCheckEnumsFromDdl, parseSqliteChecks } from '../check-enums.js'

const SKIP_TABLES = new Set(['sqlite_sequence', MIGRATION_TRACKING_TABLE])

interface SqliteColumnRow {
  name: string
  type: string
  notnull: number
  pk: number
  dflt_value: unknown
  /** 0=regular, 1=virtual-table hidden, 2=virtual generated, 3=stored generated */
  hidden: number
}

export class SqliteIntrospector implements DbIntrospector {
  constructor(private readonly db: SyncSqliteDatabase) {}

  async listTables(): Promise<string[]> {
    const rows = this.db
      .prepare(
        `SELECT name FROM sqlite_master
           WHERE type = 'table'
             AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
           ORDER BY name`
      )
      .all() as Array<{ name: string }>
    const shadow = this.shadowTables()
    return rows
      .map((r) => r.name)
      .filter((n) => !SKIP_TABLES.has(n) && !shadow.has(n))
  }

  /**
   * Tables a virtual table keeps its own data in — fts5's `_data` and `_idx`,
   * vec0's `_chunks` and `_rowids`. They are created by the `CREATE VIRTUAL
   * TABLE` and belong to its module, so typing them would only invite writes
   * that corrupt the index. SQLite marks them `shadow` in `table_list` while
   * the module is loaded; without it they read as plain tables.
   */
  private shadowTables(): Set<string> {
    const listed = this.db.prepare('PRAGMA table_list').all() as Array<{
      name: string
      type: string
    }>
    const shadow = new Set(
      listed.filter((t) => t.type === 'shadow').map((t) => t.name)
    )

    // sqlite-vec 0.1 leaves one kind out of its own shadow set: the per-column
    // `<table>_vector_chunksNN` it stores the vectors themselves in.
    const vec0Tables = (
      this.db
        .prepare(
          `SELECT name, sql FROM sqlite_master
             WHERE type = 'table' AND sql LIKE 'create virtual table%'`
        )
        .all() as Array<{ name: string; sql: string }>
    ).filter((t) => /\busing\s+vec0\b/i.test(t.sql))
    for (const { name: table } of listed) {
      if (
        vec0Tables.some(({ name }) =>
          new RegExp(`^${escapeRegExp(name)}_vector_chunks\\d+$`).test(table)
        )
      ) {
        shadow.add(table)
      }
    }
    return shadow
  }

  async getColumns(table: string): Promise<ColumnInfo[]> {
    const escaped = `"${table.replace(/"/g, '""')}"`
    const rows = this.db
      .prepare(`PRAGMA table_xinfo(${escaped})`)
      .all() as unknown as SqliteColumnRow[]
    const ddl = this.tableDdl(table)
    const enumsByColumn = ddl ? parseCheckEnumsFromDdl(ddl) : new Map()
    // SQLite retains the original generated expression in sqlite_schema.
    const definitions =
      ddl && rows.some((c) => c.hidden === 2 || c.hidden === 3)
        ? tableDefinitions(ddl, table).columns
        : undefined
    const visible = rows.filter((c) => c.hidden !== 1)
    const checksByColumn = ddl
      ? parseSqliteChecks(
          ddl,
          visible.map((c) => c.name)
        )
      : new Map()
    return visible.map((c) => ({
      name: c.name,
      type: c.type,
      notNull: Boolean(c.notnull),
      pk: c.pk > 0,
      defaultValue: c.dflt_value != null ? String(c.dflt_value) : null,
      ...((c.hidden === 2 || c.hidden === 3) && {
        generationExpression: definitions
          ?.get(c.name)
          ?.match(/\bas\s*\(([\s\S]*)\)/i)?.[1],
        generationStored: c.hidden === 3,
      }),
      generated: c.hidden === 2 || c.hidden === 3,
      enumValues: enumsByColumn.get(c.name),
      ...(checksByColumn.has(c.name) && {
        checks: checksByColumn.get(c.name),
      }),
    }))
  }

  /**
   * The table's stored `CREATE TABLE` statement, which SQLite keeps verbatim,
   * comments included. It is the only place its `CHECK` constraints live: there
   * are no native enums, but a `CHECK (col IN ('a','b',…))` is an enum by
   * another name, so each constrained column is read back with its allowed
   * values for codegen to type as a union, and every single-column check is
   * kept by name for the diff.
   */
  private tableDdl(table: string): string | null {
    const row = this.db
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`
      )
      .get(table) as { sql: string | null } | undefined
    return row?.sql ?? null
  }

  async getForeignKeys(table: string): Promise<ForeignKeyInfo[]> {
    const escaped = `"${table.replace(/"/g, '""')}"`
    const rows = this.db
      .prepare(`PRAGMA foreign_key_list(${escaped})`)
      .all() as Array<{ from: string; table: string; to: string }>
    return rows.map((r) => ({
      column: r.from,
      foreignTable: r.table,
      foreignColumn: r.to,
    }))
  }

  async getAllColumns(): Promise<Map<string, ColumnInfo[]>> {
    const byTable = new Map<string, ColumnInfo[]>()
    for (const table of await this.listTables()) {
      byTable.set(table, await this.getColumns(table))
    }
    return byTable
  }

  async getAllForeignKeys(): Promise<Map<string, ForeignKeyInfo[]>> {
    const byTable = new Map<string, ForeignKeyInfo[]>()
    for (const table of await this.listTables()) {
      const fks = await this.getForeignKeys(table)
      if (fks.length > 0) byTable.set(table, fks)
    }
    return byTable
  }

  async listEnums(): Promise<EnumInfo[]> {
    return []
  }

  async close(): Promise<void> {
    this.db.close()
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
