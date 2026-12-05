import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  Kysely,
  SqliteDialect,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  CamelCasePlugin,
  DummyDriver,
  sql,
} from 'kysely'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { compileTables } from '../../src/schema/index.js'
import { defineTablesFor } from '../../src/schema/typed-tables.js'

const tables = defineTablesFor<any>()({
  orderLines: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      unitPrice: { type: 'integer', required: true },
      quantity: { type: 'integer', required: true },
      discount: {
        type: 'integer',
        required: true,
        check: (eb: any) => eb('discount', '<=', eb.ref('unitPrice')),
      },
      total: {
        type: 'integer',
        computed: (eb: any) =>
          eb(eb('unitPrice', '-', eb.ref('discount')), '*', eb.ref('quantity')),
      },
      status: {
        type: 'text',
        required: true,
        check: (eb: any) => eb('status', 'in', ['open', "it's paid"]),
      },
    },
    checks: {
      positive: (eb: any) =>
        eb.and([eb('quantity', '>', 0), eb('unitPrice', '>=', 0)]),
    },
  },
})

const ctx = (db: Kysely<any>) =>
  ({
    mysql: false,
    table: (n: string) => n as never,
    key: 'text' as never,
    text: 'text' as never,
    textDefault: (v: string) => v as never,
    references: (c: any) => c,
    foreignKeys: () => (b: any) => b,
  }) as never

const statements = (db: Kysely<any>) =>
  compileTables(tables as never)
    .map((factory) => factory(db, {}, ctx(db))!)
    .filter(Boolean)

const insert = (db: Kysely<any>, row: Record<string, unknown>) =>
  db
    .insertInto('orderLines')
    .values({
      id: 1,
      unitPrice: 100,
      quantity: 3,
      discount: 10,
      status: 'open',
      ...row,
    })
    .execute()

describe('computed columns and checks (spike)', () => {
  test('postgres computes the column and enforces every check', async () => {
    const pg = new PGlite()
    const compiler = new Kysely<any>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => new PostgresIntrospector(d),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      plugins: [new CamelCasePlugin()],
    })
    const sqls = statements(compiler).map((s) => s.compile())
    console.log(sqls[0]!.sql)
    assert.deepEqual(sqls[0]!.parameters, [])
    for (const s of sqls) await pg.exec(s.sql)
    await pg.exec(
      `insert into order_lines (id, unit_price, quantity, discount, status) values (1, 100, 3, 10, 'it''s paid')`
    )
    const row = await pg.query<{ total: number }>(
      'select total from order_lines'
    )
    assert.equal(row.rows[0]!.total, 270)
    const refused = async (values: string, constraint: RegExp) =>
      assert.rejects(
        pg.exec(
          `insert into order_lines (id, unit_price, quantity, discount, status) values ${values}`
        ),
        constraint
      )
    await refused(
      `(2, 100, 3, 200, 'open')`,
      /order_lines_discount_.*custom_check/
    )
    await refused(`(3, 100, 0, 0, 'open')`, /order_lines_positive_check/)
    await refused(`(4, 100, 1, 0, 'nope')`, /order_lines_status_.*custom_check/)
    await assert.rejects(
      pg.exec(
        `insert into order_lines (id, unit_price, quantity, discount, status, total) values (5, 1, 1, 0, 'open', 9)`
      ),
      /non-DEFAULT value into column "total"/
    )
  })

  test('sqlite computes the column, and gets no checks', async () => {
    const db = new Kysely<any>({
      dialect: new SqliteDialect({ database: new Database(':memory:') }),
      plugins: [new CamelCasePlugin()],
    })
    for (const s of statements(db)) await s.execute()
    await insert(db, {})
    const row = await db
      .selectFrom('orderLines')
      .select('total')
      .where('total', '>', 200)
      .executeTakeFirst()
    assert.equal(row?.total, 270)
    await insert(db, { id: 2, discount: 200 })
    const ddl = statements(db)[0]!.compile().sql
    assert.ok(!/ stored/.test(ddl), ddl)
    await sql`alter table order_lines add column doubled integer generated always as (quantity * 2) virtual`.execute(
      db
    )
    await db.destroy()
  })

  test('a wrong declaration is refused by name', () => {
    const bad = (columns: object) => () =>
      compileTables({
        t: { columns: { a: { type: 'integer' }, ...columns } },
      } as never)
    assert.throws(
      bad({
        b: { type: 'integer', computed: (eb: any) => eb('nope', '+', 1) },
      }),
      /uses 'nope'/
    )
    assert.throws(
      bad({
        b: {
          type: 'integer',
          default: 1,
          computed: (eb: any) => eb('a', '+', 1),
        },
      }),
      /cannot have 'default'/
    )
    assert.throws(
      bad({ b: { computed: (eb: any) => eb('a', '+', 1) } }),
      /'t\.b' has no type/
    )
    assert.throws(
      bad({
        b: { type: 'integer', computed: (eb: any) => eb('a', '+', 1) },
        c: { type: 'integer', computed: (eb: any) => eb('b', '+', 1) },
      }),
      /computed too/
    )
  })
})
