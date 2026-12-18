import { isRowCheck } from '../check-migration.js'
import type {
  DbIntrospector,
  ColumnInfo,
  ForeignKeyInfo,
  EnumInfo,
} from '../db-introspector.js'
import { MIGRATION_TRACKING_TABLE } from '@pikku/migrator-sql'
import type { MysqlQueryClient } from './mysql-client.js'
import {
  mysqlCheckClause,
  mysqlCheckColumn,
  mysqlCheckEnumValues,
  normaliseCheck,
} from '../check-enums.js'

interface MysqlColumnRow {
  table_name: string
  column_name: string
  column_type: string
  is_nullable: string
  column_default: string | null
  extra: string
  generation_expression: string | null
  column_key: string
}

interface MysqlCheckRow {
  table_name: string
  constraint_name: string
  check_clause: string
  /** `YES` or `NO`; absent from MariaDB's view. */
  enforced?: string
}

interface MysqlForeignKeyRow {
  table_name: string
  column_name: string
  referenced_table_name: string
  referenced_column_name: string
}

/**
 * The values of an `enum('a','b')` column type, unescaped.
 *
 * MySQL doubles a quote inside a literal (`'it''s'`), and the column type is the
 * only place the values live — there is no catalog of enum types to join to.
 */
export function parseEnumValues(columnType: string): string[] | undefined {
  if (!/^enum\(/i.test(columnType)) return undefined
  return [...columnType.matchAll(/'((?:[^']|'')*)'/g)].map((m) =>
    m[1]!.replace(/''/g, "'")
  )
}

/**
 * `type` is the full column type (`varchar(255)`, `decimal(10,2)`), not the bare
 * `data_type`: it is what an `ALTER TABLE … ADD COLUMN` has to be written with,
 * and a `varchar` with no length is not a type MySQL accepts.
 */
function toColumn(row: MysqlColumnRow): ColumnInfo {
  const autoIncrement = /auto_increment/i.test(row.extra)
  return {
    name: row.column_name,
    type: row.column_type,
    notNull: row.is_nullable === 'NO',
    pk: row.column_key === 'PRI',
    defaultValue:
      row.column_default ?? (autoIncrement ? 'AUTO_INCREMENT' : null),
    // `DEFAULT_GENERATED` is an expression default, which is writable.
    ...(row.generation_expression && {
      generationExpression: row.generation_expression,
      generationStored: /STORED GENERATED/i.test(row.extra),
    }),
    generated: /\b(VIRTUAL|STORED) GENERATED\b/i.test(row.extra),
    enumValues: parseEnumValues(row.column_type),
  }
}

/**
 * Introspects the database the connection is using. MySQL calls what Postgres
 * calls a schema a database, so there is never a qualifier on a table name.
 */
export class MysqlIntrospector implements DbIntrospector {
  constructor(private readonly client: MysqlQueryClient) {}

  async connect(): Promise<void> {}

  async listTables(): Promise<string[]> {
    const { rows } = await this.client.query<{ table_name: string }>(
      `SELECT table_name AS table_name
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    )
    return rows
      .map((r) => r.table_name)
      .filter((name) => name !== MIGRATION_TRACKING_TABLE)
  }

  async getColumns(table: string): Promise<ColumnInfo[]> {
    return (await this.getAllColumns()).get(table) ?? []
  }

  async getForeignKeys(table: string): Promise<ForeignKeyInfo[]> {
    return (await this.getAllForeignKeys()).get(table) ?? []
  }

  async getAllColumns(): Promise<Map<string, ColumnInfo[]>> {
    const { rows } = await this.client.query<MysqlColumnRow>(
      `SELECT table_name AS table_name, column_name AS column_name,
              column_type AS column_type,
              is_nullable AS is_nullable, column_default AS column_default,
              generation_expression AS generation_expression, extra AS extra, column_key AS column_key
       FROM information_schema.columns
       WHERE table_schema = DATABASE()
       ORDER BY table_name, ordinal_position`
    )
    const byTable = new Map<string, ColumnInfo[]>()
    for (const row of rows) {
      if (row.table_name === MIGRATION_TRACKING_TABLE) continue
      const columns = byTable.get(row.table_name) ?? []
      columns.push(toColumn(row))
      byTable.set(row.table_name, columns)
    }
    await this.attachChecks(byTable)
    return byTable
  }

  /**
   * Reads each `CHECK` back from `information_schema.check_constraints` and
   * gives it to the one column its condition names, as {@link ColumnInfo.checks}
   * and, for a `` `col` in ('a', 'b') ``, as the column's enum values.
   *
   * A server without that view (MySQL before 8.0.16 parses `CHECK` and ignores
   * it) has no checks to read, so the columns are left as they are.
   */
  private async attachChecks(
    byTable: Map<string, ColumnInfo[]>
  ): Promise<void> {
    // MySQL keeps check names schema-wide and says whether each is enforced
    // (8.0.16+); MariaDB lets a name repeat across tables, has no such column,
    // and names the table on both views, so it is asked the second way.
    const from = `FROM information_schema.check_constraints cc
         JOIN information_schema.table_constraints tc
           ON tc.constraint_schema = cc.constraint_schema
          AND tc.constraint_name = cc.constraint_name`
    const queries = [
      `SELECT tc.table_name AS table_name,
                cc.constraint_name AS constraint_name,
                cc.check_clause AS check_clause,
                tc.enforced AS enforced
         ${from}
          AND tc.constraint_type = 'CHECK'
         WHERE tc.table_schema = DATABASE()
         ORDER BY tc.table_name, cc.constraint_name`,
      `SELECT tc.table_name AS table_name,
                cc.constraint_name AS constraint_name,
                cc.check_clause AS check_clause
         ${from}
          AND tc.table_name = cc.table_name
          AND tc.constraint_type = 'CHECK'
         WHERE tc.table_schema = DATABASE()
         ORDER BY tc.table_name, cc.constraint_name`,
    ]
    let rows: MysqlCheckRow[] | undefined
    for (const query of queries) {
      try {
        ;({ rows } = await this.client.query<MysqlCheckRow>(query))
        break
      } catch {
        // Try the other server's spelling; neither means no such view.
      }
    }
    if (!rows) return
    for (const row of rows) {
      const columns = byTable.get(row.table_name)
      if (!columns) continue
      const owner = mysqlCheckColumn(
        row.check_clause,
        columns.map((c) => c.name)
      )
      // Track a multi-column rule once. The migration planner groups it by table.
      const column =
        columns.find((c) => c.name === owner) ??
        (isRowCheck(row.constraint_name) ? columns[0] : undefined)
      if (!column) continue
      // `NOT ENFORCED` keeps the check and ignores it: it is not a constraint
      // the column has, and no enum is read from it.
      const enforced = String(row.enforced ?? 'YES').toUpperCase() !== 'NO'
      column.checks = [
        ...(column.checks ?? []),
        {
          name: row.constraint_name,
          expression: normaliseCheck(mysqlCheckClause(row.check_clause)),
          ...(enforced ? {} : { enforced: false }),
        },
      ]
      if (enforced && owner) {
        column.enumValues ??= mysqlCheckEnumValues(row.check_clause)
      }
    }
  }

  async getAllForeignKeys(): Promise<Map<string, ForeignKeyInfo[]>> {
    const { rows } = await this.client.query<MysqlForeignKeyRow>(
      `SELECT table_name AS table_name, column_name AS column_name,
              referenced_table_name AS referenced_table_name,
              referenced_column_name AS referenced_column_name
       FROM information_schema.key_column_usage
       WHERE table_schema = DATABASE()
         AND referenced_table_schema = DATABASE()
         AND referenced_table_name IS NOT NULL
       ORDER BY table_name, constraint_name, ordinal_position`
    )
    const byTable = new Map<string, ForeignKeyInfo[]>()
    for (const row of rows) {
      if (row.table_name === MIGRATION_TRACKING_TABLE) continue
      const fks = byTable.get(row.table_name) ?? []
      fks.push({
        column: row.column_name,
        foreignTable: row.referenced_table_name,
        foreignColumn: row.referenced_column_name,
      })
      byTable.set(row.table_name, fks)
    }
    return byTable
  }

  async listEnums(): Promise<EnumInfo[]> {
    return []
  }

  async close(): Promise<void> {}
}
