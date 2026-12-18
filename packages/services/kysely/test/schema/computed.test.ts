import { execFileSync } from 'node:child_process'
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
import { defineTables } from '@pikku/core/db'

const tables = defineTables({
  orderLines: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      unitPrice: { type: 'integer', required: true },
      quantity: { type: 'integer', required: true },
      discount: {
        type: 'integer',
        required: true,
        check: (eb) => eb('discount', '<=', eb.ref('unitPrice')),
      },
      total: {
        type: 'integer',
        computed: (eb) =>
          eb(eb('unitPrice', '-', eb.ref('discount')), '*', eb.ref('quantity')),
      },
      status: {
        type: 'text',
        required: true,
        check: (eb) => eb('status', 'in', ['open', "it's paid"]),
      },
    },
    checks: {
      positive: (eb) =>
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
  compileTables(tables)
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

describe('computed columns and checks', () => {
  test('the public helper checks references and predicate types', () => {
    execFileSync(
      'tsc',
      [
        '--ignoreConfig',
        '--strict',
        '--noEmit',
        '--skipLibCheck',
        '--module',
        'nodenext',
        '--target',
        'es2022',
        'good.ts',
        'bad.ts',
      ],
      { cwd: new URL('./types/', import.meta.url), stdio: 'inherit' }
    )
  })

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
    await refused(`(3, 100, 0, 0, 'open')`, /order_lines_positive_.*rule_check/)
    await refused(`(4, 100, 1, 0, 'nope')`, /order_lines_status_.*custom_check/)
    await assert.rejects(
      pg.exec(
        `insert into order_lines (id, unit_price, quantity, discount, status, total) values (5, 1, 1, 0, 'open', 9)`
      ),
      /non-DEFAULT value into column "total"/
    )
  })

  const compiler = (kind: 'postgres' | 'sqlite') =>
    kind === 'sqlite'
      ? new Kysely<any>({
          dialect: new SqliteDialect({ database: new Database(':memory:') }),
          plugins: [new CamelCasePlugin()],
        })
      : new Kysely<any>({
          dialect: {
            createAdapter: () => new PostgresAdapter(),
            createDriver: () => new DummyDriver(),
            createIntrospector: (d) => new PostgresIntrospector(d),
            createQueryCompiler: () => new PostgresQueryCompiler(),
          },
          plugins: [new CamelCasePlugin()],
        })
  const one = (extra: object, table: object = {}) => ({
    t: {
      columns: {
        a: { type: 'integer' },
        b: {
          type: 'integer',
          computed: (eb: any) => eb('a', '*', 2),
          ...extra,
        },
      },
      ...table,
    },
  })
  const build = (kind: 'postgres' | 'sqlite', declaration: object) => {
    const db = compiler(kind)
    return compileTables(declaration as never)
      .map((factory) => factory(db, {}, ctx(db))!)
      .filter(Boolean)
  }

  test('sqlite computes a virtual column that can be filtered', async () => {
    const db = compiler('sqlite')
    const [create] = compileTables(one({}) as never).map((factory) =>
      factory(db, {}, ctx(db))!
    )
    assert.ok(!/ stored/.test(create!.compile().sql))
    await create!.execute()
    await db.insertInto('t').values({ a: 135 }).execute()
    assert.equal(
      (
        await db
          .selectFrom('t')
          .select('b')
          .where('b', '>', 200)
          .executeTakeFirst()
      )?.b,
      270
    )
    await sql`alter table t add column c integer generated always as (a * 3) virtual`.execute(
      db
    )
    await db.destroy()
  })

  test('postgres stores by default and can compute on read', async () => {
    assert.match(build('postgres', one({}))[0]!.compile().sql, / stored/)
    const virtual = build('postgres', one({ stored: false }))[0]!.compile().sql
    assert.ok(!/ stored/.test(virtual), virtual)
    const pg = new PGlite()
    await pg.exec(
      `${virtual} ; insert into t (a) values (4)`.replace(' ;', ';')
    )
    assert.equal(
      (await pg.query<{ b: number }>('select b from t')).rows[0]!.b,
      8
    )
  })

  test('required and default work beside computed columns', async () => {
    const declaration = {
      t: {
        columns: {
          a: { type: 'integer' },
          qty: { type: 'integer', required: true, default: 2 },
          stored: {
            type: 'integer',
            required: true,
            computed: (eb: any) => eb('a', '*', eb.ref('qty')),
          },
          onRead: {
            type: 'integer',
            required: true,
            stored: false,
            computed: (eb: any) => eb('a', '+', eb.ref('qty')),
          },
        },
      },
    }
    const lite = compiler('sqlite')
    const sqliteDeclaration = {
      t: {
        columns: {
          ...declaration.t.columns,
          stored: { ...declaration.t.columns.stored, stored: false },
        },
      },
    }
    for (const f of compileTables(sqliteDeclaration as never))
      await f(lite, {}, ctx(lite))!.execute()
    await lite.insertInto('t').values({ a: 5 }).execute()
    assert.deepEqual(
      await lite
        .selectFrom('t')
        .select(['qty', 'stored', 'onRead'])
        .executeTakeFirst(),
      { qty: 2, stored: 10, onRead: 7 }
    )
    await assert.rejects(
      lite.insertInto('t').values({ a: null }).execute(),
      /NOT NULL/
    )
    await lite.destroy()

    const pg = new PGlite()
    for (const s of build('postgres', declaration))
      await pg.exec(s.compile().sql)
    await pg.exec('insert into t (a) values (5)')
    assert.deepEqual(
      (await pg.query('select qty, stored, on_read from t')).rows[0],
      { qty: 2, stored: 10, on_read: 7 }
    )
    await assert.rejects(pg.exec('insert into t (a) values (null)'), /not-null/)
  })

  test('refuses what the engine cannot do', () => {
    assert.throws(
      () => build('sqlite', one({ stored: true })),
      /stored computed column, which SQLite cannot add/
    )
    assert.throws(
      () => build('sqlite', one({ check: (eb: any) => eb('a', '>', 0) })),
      /'t\.b' has a check/
    )
    assert.throws(
      () =>
        build(
          'sqlite',
          one({}, { checks: { k: (eb: any) => eb('a', '>', 0) } })
        ),
      /'t' has checks/
    )
    assert.throws(
      () => build('postgres', one({ stored: false, index: true })),
      /virtual and indexed/
    )
    assert.throws(
      () => build('postgres', one({ stored: false }, { unique: [['b']] })),
      /virtual and indexed/
    )
  })

  test('a wrong declaration is refused by name', () => {
    const bad = (columns: object) => () =>
      compileTables({
        t: { columns: { a: { type: 'integer' }, ...columns } },
      } as never)
    assert.throws(
      bad({ b: { type: 'integer', stored: true } }),
      /requires a computed column/
    )
    assert.throws(
      bad({ b: { type: 'integer', check: true } }),
      /expression callback/
    )
    assert.throws(
      bad({
        b: {
          type: 'integer',
          computed: (eb: any) => eb.ref('a'),
          primaryKey: true,
        },
      }),
      /cannot have 'primaryKey'/
    )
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
