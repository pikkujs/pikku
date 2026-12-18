/**
 * The SQL of a list request, run on SQLite and, for the
 * Postgres expressions, on PGlite.
 */
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import {
  CamelCasePlugin,
  DummyDriver,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteAdapter,
  SqliteDialect,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from 'kysely'
import * as filters from '@pikku/core/collections'
import * as sqlHelpers from '../src/collections.js'

const sqlite = (plugins: any[] = []) => {
  const raw = new Database(':memory:')
  return {
    raw,
    db: new Kysely<any>({
      dialect: new SqliteDialect({ database: raw }),
      plugins,
    }),
  }
}

const runtime = { ...filters, ...sqlHelpers } as unknown as Record<
  string,
  (...args: any[]) => any
>

const KINDS = {
  id: 'number',
  name: 'string',
  email: 'string',
  qty: 'number',
  day: 'string',
  done: 'boolean',
  at: 'datetime',
  photo: 'string',
  topicId: 'string',
} as const

/** Every operator on every column: what the generated code narrows per column. */
const columnsOf = (kinds: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(kinds).map(([column, kind]) => [
      column,
      { kind, operators: filters.collectionFilterOperatorNames },
    ])
  )
const COLUMNS = columnsOf(KINDS)

/** The rows a filter matches, whichever way it was given. */
const matching = <Query extends { where: any }>(
  query: Query,
  db: unknown,
  filter: unknown,
  columns: Record<string, unknown> = COLUMNS
): Query =>
  runtime.collectionWhere!(
    query,
    db,
    runtime.collectionFilterTree!(filter, columns),
    columns
  )

describe('the filters on SQLite', () => {
  const { raw, db } = sqlite()
  before(() => {
    raw.exec(`
      create table topic (id text primary key, title text);
      insert into topic values ('t1', 'Zebra'), ('t2', 'apple 10'), ('t3', 'Apple 2');
      create table item (id integer primary key, name text, email text, qty integer, day text, done integer, at text, photo text, topicId text);
      insert into item values
        (1, '100% sure', 'a@x.io', 5, '2026-01-10', 1, '2026-01-10 08:00:00', 'k.png', 't1'),
        (2, '100 sure', 'b_b@x.io', 10, '2026-02-10', 0, '2026-02-10T08:00:00.000Z', '', 't2'),
        (3, 'under_score', NULL, NULL, NULL, 0, NULL, NULL, NULL),
        (4, 'underXscore', 'd!d@x.io', 2, '2026-03-10', 1, '2026-03-10T08:00:00.000Z', NULL, 't3'),
        (5, '', '', 7, '2026-01-10', 0, NULL, NULL, 't1');
    `)
  })
  const ids = async (filter: unknown) => {
    const query = matching(db.selectFrom('item').select('id'), db, filter)
    return (await query.orderBy('id').execute()).map((r: any) => r.id)
  }

  test('contains takes % _ and the escape character as plain characters', async () => {
    assert.deepEqual(await ids({ name: { contains: '100%' } }), [1])
    assert.deepEqual(await ids({ name: { contains: '_score' } }), [3])
    assert.deepEqual(await ids({ email: { contains: '!d' } }), [4])
    assert.deepEqual(await ids({ email: { contains: 'B_B' } }), [2])
    assert.deepEqual(await ids({ name: { contains: 'SURE' } }), [1, 2])
  })

  test('startsWith matches the start only', async () => {
    assert.deepEqual(await ids({ name: { startsWith: '100' } }), [1, 2])
    assert.deepEqual(await ids({ name: { startsWith: 'sure' } }), [])
    assert.deepEqual(await ids({ name: { startsWith: 'under_' } }), [3])
  })

  test('isEmpty is a missing value, and for text an empty one too', async () => {
    assert.deepEqual(await ids({ email: { isEmpty: true } }), [3, 5])
    assert.deepEqual(await ids({ email: { isEmpty: false } }), [1, 2, 4])
    assert.deepEqual(await ids({ qty: { isEmpty: true } }), [3])
    assert.deepEqual(await ids({ at: { isEmpty: true } }), [3, 5])
    assert.deepEqual(await ids({ photo: { isEmpty: true } }), [2, 3, 4, 5])
    assert.deepEqual(await ids({ photo: { isEmpty: false } }), [1])
    assert.deepEqual(await ids({ topicId: { isEmpty: true } }), [3])
  })

  test('between holds both bounds, in either order', async () => {
    assert.deepEqual(await ids({ qty: { between: [5, 10] } }), [1, 2, 5])
    assert.deepEqual(await ids({ qty: { between: [10, 5] } }), [1, 2, 5])
    assert.deepEqual(
      await ids({ day: { between: ['2026-01-10', '2026-02-10'] } }),
      [1, 2, 5]
    )
    assert.deepEqual(
      await ids({
        at: { between: ['2026-02-10T08:00:00Z', '2026-01-10T08:00:00Z'] },
      }),
      [1, 2]
    )
  })

  test('not and notIn keep a row with no value', async () => {
    assert.deepEqual(await ids({ qty: { not: 5 } }), [2, 3, 4, 5])
    assert.deepEqual(await ids({ qty: { notIn: [5, 10] } }), [3, 4, 5])
    assert.deepEqual(await ids({ topicId: { not: 't1' } }), [2, 3, 4])
    assert.deepEqual(await ids({ done: { not: true } }), [2, 3, 5])
  })

  test('equals and in still work, and leaves combine', async () => {
    assert.deepEqual(await ids({ qty: { in: [5, 2] } }), [1, 4])
    assert.deepEqual(
      await ids({ qty: { gte: 5 }, name: { contains: 'sure' } }),
      [1, 2]
    )
  })

  test('and, or and not nest', async () => {
    // (qty > 6 and day in 2026-02..) or (qty < 6 and done)
    assert.deepEqual(
      await ids({
        or: [
          {
            and: [{ qty: { gt: 6 } }, { day: { startsWith: '2026-02' } }],
          },
          { and: [{ qty: { lt: 6 } }, { done: { equals: true } }] },
        ],
      }),
      [1, 2, 4]
    )
    assert.deepEqual(
      await ids({ or: [{ qty: { equals: 5 } }, { name: { equals: '' } }] }),
      [1, 5]
    )
    assert.deepEqual(
      await ids({
        and: [
          { or: [{ done: { equals: true } }, { qty: { gt: 6 } }] },
          { name: { contains: 'sure' } },
        ],
      }),
      [1, 2]
    )
  })

  test('not is the complement: a row with no value is one it brings back', async () => {
    // qty = 5 is unknown for row 3, so a plain SQL not would drop it.
    assert.deepEqual(await ids({ not: { qty: { equals: 5 } } }), [2, 3, 4, 5])
    assert.deepEqual(await ids({ not: { qty: { gt: 4 } } }), [3, 4])
    assert.deepEqual(
      await ids({
        not: { or: [{ qty: { equals: 5 } }, { done: { equals: true } }] },
      }),
      [2, 3, 5]
    )
    assert.deepEqual(await ids({ not: { not: { qty: { equals: 5 } } } }), [1])
    const both = [
      ...(await ids({ qty: { gt: 4 } })),
      ...(await ids({ not: { qty: { gt: 4 } } })),
    ]
    assert.deepEqual(both.sort(), [1, 2, 3, 4, 5])
  })

  test('a value that looks like SQL is a bound parameter, not SQL', async () => {
    const value = "x' or 1=1; drop table item; --"
    const { sql, parameters } = matching(
      db.selectFrom('item').select('id'),
      db,
      { or: [{ name: { equals: value } }, { not: { name: { in: [value] } } }] }
    ).compile()
    assert.ok(!sql.includes('drop table'))
    assert.ok(!sql.includes('1=1'))
    assert.deepEqual(parameters, [value, value])
    assert.deepEqual(await ids({ name: { equals: value } }), [])
    assert.equal((await ids({ name: { contains: '' } })).length, 5)
  })

  test('a condition counts what it matches', async () => {
    const query = matching(db.selectFrom('item'), db, { qty: { gt: 4 } })
    const { total } = await query
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .executeTakeFirstOrThrow()
    assert.equal(Number(total), 3)
  })
})

describe('the sort on SQLite', () => {
  const { raw, db } = sqlite()
  before(() => {
    raw.exec(`
      create table topic (id text primary key, title text);
      insert into topic values ('t1', 'Zebra'), ('t2', 'apple 10'), ('t3', 'Apple 2');
      create table item (id integer primary key, name text, qty integer, at text, topicId text);
      insert into item values
        (1, 'Lesson 10', 10, '2026-03-10 08:00:00', 't1'),
        (2, 'lesson 2', 2, '2026-01-10T08:00:00.000Z', 't2'),
        (3, 'Lesson 1', 100, NULL, 't3'),
        (4, NULL, NULL, '2026-02-10T08:00:00.000Z', NULL),
        (5, 'Unit 1 Lesson 10', 9, NULL, 't3'),
        (6, 'Unit 1 Lesson 9', 9, NULL, NULL),
        (7, 'banana', 1, NULL, NULL),
        (8, 'Apple', 1, NULL, NULL);
    `)
  })
  const SPEC: Record<string, unknown> = {
    name: { kind: 'string' },
    qty: { kind: 'number' },
    at: { kind: 'datetime' },
    topicId: {
      kind: 'string',
      via: { table: 'topic', key: 'id', title: 'title', kind: 'string' },
    },
  }
  const sorted = async (column: string, direction: 'asc' | 'desc') =>
    (
      await runtime.collectionSort!(
        db.selectFrom('item').select('id'),
        db,
        'item',
        column,
        direction,
        SPEC[column]
      )
        .orderBy('id', 'asc')
        .execute()
    ).map((r: any) => r.id)

  test('text is in a person order: case apart, and numbers by value', async () => {
    assert.deepEqual(await sorted('name', 'asc'), [8, 7, 3, 2, 1, 6, 5, 4])
    assert.deepEqual(await sorted('name', 'desc'), [5, 6, 1, 2, 3, 7, 8, 4])
  })

  test('numbers sort by value, not as text, and a missing value comes last either way', async () => {
    assert.deepEqual(await sorted('qty', 'asc'), [7, 8, 2, 5, 6, 1, 3, 4])
    assert.deepEqual(await sorted('qty', 'desc'), [3, 1, 5, 6, 2, 7, 8, 4])
  })

  test('times sort as times, whatever form they are stored in', async () => {
    const asc = await sorted('at', 'asc')
    assert.deepEqual(asc.slice(0, 3), [2, 4, 1])
    const desc = await sorted('at', 'desc')
    assert.deepEqual(desc.slice(0, 3), [1, 4, 2])
  })

  test('a relation sorts by the title of the record it links', async () => {
    // Apple 2, apple 10, Zebra: t3, t2, t1. Rows with no link last.
    assert.deepEqual(
      (await sorted('topicId', 'asc')).slice(0, 5),
      [3, 5, 2, 1, 4]
    )
    assert.deepEqual(
      (await sorted('topicId', 'desc')).slice(0, 5),
      [1, 2, 3, 5, 4]
    )
  })

  test('the primary key keeps rows that sort alike in one order', async () => {
    assert.deepEqual((await sorted('qty', 'asc')).slice(0, 2), [7, 8])
    assert.deepEqual((await sorted('qty', 'asc')).slice(3, 5), [5, 6])
  })
})

describe('a relation sort through a snake-casing plugin', () => {
  test('finds the linked title in a column the plugin renames', async () => {
    const { raw, db } = sqlite([new CamelCasePlugin()])
    raw.exec(`
      create table teacher (id text primary key, full_name text);
      insert into teacher values ('t1', 'Zed'), ('t2', 'Ann');
      create table lesson (id integer primary key, teacher_id text);
      insert into lesson values (1, 't1'), (2, 't2');
    `)
    const rows = await runtime.collectionSort!(
      db.selectFrom('lesson').select('id'),
      db,
      'lesson',
      'teacherId',
      'asc',
      {
        kind: 'string',
        via: { table: 'teacher', key: 'id', title: 'fullName', kind: 'string' },
      }
    ).execute()
    assert.deepEqual(
      rows.map((r: any) => r.id),
      [2, 1]
    )
  })
})

describe('the expressions on Postgres', () => {
  const pg = new PGlite()
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (d: any) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  })
  const run = async (query: {
    compile(): { sql: string; parameters: readonly unknown[] }
  }) => {
    const { sql, parameters } = query.compile()
    return (await pg.query(sql, parameters as unknown[])).rows as any[]
  }
  before(async () => {
    await pg.exec(`
      create table item (id integer primary key, name text, qty integer);
      insert into item values (1, 'Lesson 10', 10), (2, 'lesson 2', NULL), (3, 'Lesson 1', 3), (4, NULL, 1), (5, '100%', 2), (6, '', 5);
    `)
  })
  const columns = columnsOf({ name: 'string', qty: 'number' })

  test('sorts text naturally and puts a missing value last', async () => {
    const order = async (direction: 'asc' | 'desc') =>
      (
        await run(
          runtime.collectionSort!(
            db.selectFrom('item').select('id'),
            db,
            'item',
            'name',
            direction,
            { kind: 'string' }
          ).orderBy('id')
        )
      ).map((r) => r.id)
    assert.deepEqual(await order('asc'), [6, 5, 3, 2, 1, 4])
    assert.deepEqual(await order('desc'), [1, 2, 3, 5, 6, 4])
  })

  test('filters as it does on SQLite', async () => {
    const ids = async (filter: unknown) =>
      (
        await run(
          matching(
            db.selectFrom('item').select('id'),
            db,
            filter,
            columns
          ).orderBy('id')
        )
      ).map((r) => r.id)
    assert.deepEqual(await ids({ name: { contains: '0%' } }), [5])
    assert.deepEqual(await ids({ name: { startsWith: 'lesson' } }), [1, 2, 3])
    assert.deepEqual(await ids({ name: { isEmpty: true } }), [4, 6])
    assert.deepEqual(await ids({ qty: { between: [2, 5] } }), [3, 5, 6])
    assert.deepEqual(await ids({ qty: { not: 3 } }), [1, 2, 4, 5, 6])
    assert.deepEqual(await ids({ qty: { notIn: [3, 10] } }), [2, 4, 5, 6])
  })

  test('nests and, or and not, and not brings back a row with no value', async () => {
    const ids = async (filter: unknown) =>
      (
        await run(
          matching(
            db.selectFrom('item').select('id'),
            db,
            filter,
            columns
          ).orderBy('id')
        )
      ).map((r) => r.id)
    assert.deepEqual(
      await ids({
        or: [
          { and: [{ qty: { gt: 4 } }, { name: { startsWith: 'lesson' } }] },
          { and: [{ qty: { lt: 3 } }, { name: { contains: '0' } }] },
        ],
      }),
      [1, 5]
    )
    assert.deepEqual(await ids({ not: { qty: { gt: 4 } } }), [2, 3, 4, 5])
    assert.deepEqual(
      await ids({
        not: { or: [{ qty: { equals: 10 } }, { name: { isEmpty: true } }] },
      }),
      [2, 3, 5]
    )
  })
})

describe('the text casts of a list request per dialect', () => {
  const compiled = (
    adapter: () => any,
    introspector: any,
    compiler: () => any
  ) => {
    const db = new Kysely<any>({
      dialect: {
        createAdapter: adapter,
        createDriver: () => new DummyDriver(),
        createIntrospector: (d: any) => new introspector(d),
        createQueryCompiler: compiler,
      },
    })
    const columns = columnsOf({ name: 'string', qty: 'number' })
    const filter = (operator: string, value: unknown) =>
      matching(
        db.selectFrom('item').select('id'),
        db,
        { name: { [operator]: value } },
        columns
      ).compile().sql
    const nested = matching(
      db.selectFrom('item').select('id'),
      db,
      {
        or: [
          { and: [{ name: { contains: 'a' } }, { qty: { gt: 5 } }] },
          { not: { name: { isEmpty: true } } },
        ],
      },
      columns
    ).compile()
    const sort = runtime.collectionSort!(
      db.selectFrom('item').select('id'),
      db,
      'item',
      'name',
      'asc',
      {
        kind: 'string',
      }
    ).compile().sql
    return {
      filters: [
        filter('contains', 'a'),
        filter('startsWith', 'a'),
        filter('isEmpty', true),
        nested.sql,
      ],
      nested,
      sort,
    }
  }
  const mysql = compiled(
    () => new MysqlAdapter(),
    MysqlIntrospector,
    () => new MysqlQueryCompiler()
  )
  const postgres = compiled(
    () => new PostgresAdapter(),
    PostgresIntrospector,
    () => new PostgresQueryCompiler()
  )
  const sqliteSql = compiled(
    () => new SqliteAdapter(),
    SqliteIntrospector,
    () => new SqliteQueryCompiler()
  )

  test('casts work across independent Kysely installations', () => {
    const otherMysql = compiled(
      () => ({ supportsReturning: false, supportsTransactionalDdl: false }),
      MysqlIntrospector,
      () => new MysqlQueryCompiler()
    )
    const otherPg = compiled(
      () => ({ supportsReturning: true, supportsTransactionalDdl: true }),
      PostgresIntrospector,
      () => new PostgresQueryCompiler()
    )
    assert.deepEqual(otherMysql.filters, mysql.filters)
    assert.equal(otherMysql.sort, mysql.sort)
    assert.deepEqual(otherPg.filters, postgres.filters)
    assert.equal(otherPg.sort, postgres.sort)
  })

  test('MySQL casts to char, which is the only string type it accepts', () => {
    for (const text of [...mysql.filters, mysql.sort]) {
      assert.match(text, /as char\)/i)
      assert.doesNotMatch(text, /as text\)/i)
    }
  })

  test('MySQL compiles a nested filter to bound parameters', () => {
    assert.match(mysql.nested.sql, /where \(\(.* and .*\) or not coalesce\(/i)
    assert.deepEqual(mysql.nested.parameters, ['%a%', 5])
    assert.match(mysql.nested.sql, /\bfalse\b/i)
  })

  test('Postgres and SQLite keep text', () => {
    for (const text of [
      ...postgres.filters,
      postgres.sort,
      ...sqliteSql.filters,
      sqliteSql.sort,
    ]) {
      assert.match(text, /as text\)/i)
      assert.doesNotMatch(text, /as char\)/i)
    }
  })
})
