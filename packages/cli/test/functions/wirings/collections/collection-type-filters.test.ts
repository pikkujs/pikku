/**
 * What a list may filter and sort by, from the type of each column: the schema
 * a caller is checked against, the description a screen reads, and the SQL the
 * generated runtime builds, run on SQLite (and the Postgres expressions on
 * PGlite).
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Database } from 'bun:sqlite'
import { PGlite } from '@electric-sql/pglite'
import {
  CamelCasePlugin,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteDialect,
} from 'kysely'
import { buildCollectionsModel } from '../../../../src/functions/wirings/collections/build-collection-model.js'
import { describeCollectionsModel } from '../../../../src/functions/wirings/collections/collection-description.js'
import { serializeCollectionRuntime } from '../../../../src/functions/wirings/collections/serialize-collection-runtime.js'
import { serializeCollectionSchemas } from '../../../../src/functions/wirings/collections/serialize-collection-schemas.js'
import { collectionTempDir } from '../../../../test-fixtures/collections/temp-dir.js'

const tables = (): any => ({
  topic: {
    columns: {
      id: { type: 'key', primaryKey: true },
      title: { type: 'text', required: true },
    },
  },
  item: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      name: { type: 'text', required: true },
      email: { type: 'text', format: 'email' },
      site: { type: 'text', format: 'url' },
      body: { type: 'text' },
      qty: { type: 'integer' },
      price: { type: 'integer' },
      day: { type: 'text', format: 'isoDate' },
      done: { type: 'boolean', required: true, default: false },
      kind: { type: 'text', enum: ['a', 'b'] },
      topicId: { type: 'key', references: 'topic.id' },
      photo: { type: 'text' },
      phone: { type: 'text', security: 'pii' },
      token: { type: 'text', security: 'secret' },
      sealed: { type: 'text', form: 'sealed' },
      meta: { type: 'json' },
      createdAt: { type: 'timestamp', required: true },
      updatedAt: { type: 'timestamp', required: true },
    },
  },
})

const declaration = (item: Record<string, unknown> = {}): any => ({
  topic: {
    label: 'Topics',
    title: 'title',
    list: { columns: ['title'] },
  },
  item: {
    label: 'Items',
    title: 'name',
    list: { columns: ['name', 'qty'] },
    edit: {
      name: true,
      body: 'longtext',
      photo: {
        input: 'image',
        bucket: 'site',
        accept: ['image/png'],
        maxBytes: 1000,
      },
      topicId: 'relation',
      price: { input: 'money', currency: 'EUR' },
    },
    pii: ['phone'],
    ...item,
  },
})

const build = (item?: Record<string, unknown>, change?: (t: any) => void) => {
  const t = tables()
  change?.(t)
  return buildCollectionsModel({
    declaration: declaration(item),
    tables: t,
    buckets: ['site'],
  })
}
const itemOf = (item?: Record<string, unknown>) =>
  build(item).collections.find((c) => c.name === 'item')!

const describeItem = (item?: Record<string, unknown>) =>
  describeCollectionsModel(build(item)).find((c) => c.name === 'item')!

const dirs: string[] = []
after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true })
})
const load = async (name: string, source: string) => {
  const dir = await collectionTempDir('type-filters-')
  dirs.push(dir)
  const file = join(dir, name)
  await writeFile(file, source)
  return import(pathToFileURL(file).href)
}

describe('the defaults of list.filter and list.sort', () => {
  test('are every readable column that has behaviour, and never personal data or a secret', () => {
    const { list } = itemOf()
    assert.deepEqual(list.filter, [
      'id',
      'name',
      'qty',
      'email',
      'site',
      'body',
      'price',
      'day',
      'done',
      'kind',
      'topicId',
      'photo',
      'createdAt',
      'updatedAt',
    ])
    for (const hidden of ['phone', 'token', 'sealed', 'meta']) {
      assert.ok(!list.filter.includes(hidden), hidden)
      assert.ok(!list.sort.includes(hidden), hidden)
      assert.ok(!list.available.includes(hidden), hidden)
    }
  })

  test('leave a long text and a picture out of the sort', () => {
    const { list } = itemOf()
    assert.ok(!list.sort.includes('body'))
    assert.ok(!list.sort.includes('photo'))
    assert.ok(list.sort.includes('name'))
    assert.ok(list.sort.includes('topicId'))
  })

  test('are not applied when the collection says false, or lists its own', () => {
    assert.deepEqual(
      itemOf({ list: { columns: ['name'], filter: false } }).list.filter,
      []
    )
    assert.deepEqual(
      itemOf({ list: { columns: ['name'], sort: false } }).list.sort,
      []
    )
    const own = itemOf({
      list: { columns: ['name'], filter: ['qty'], sort: ['qty', 'name'] },
    })
    assert.deepEqual(own.list.filter, ['qty'])
    assert.deepEqual(own.list.sort, ['qty', 'name'])
  })

  test('refuse a column of personal data, a secret, or one with no order', () => {
    assert.throws(
      () => itemOf({ list: { columns: ['name'], filter: ['phone'] } }),
      /personal data/
    )
    assert.throws(
      () => itemOf({ list: { columns: ['name'], sort: ['phone'] } }),
      /personal data/
    )
    assert.throws(
      () => itemOf({ list: { columns: ['name'], filter: ['token'] } }),
      /secret/
    )
    assert.throws(
      () => itemOf({ list: { columns: ['name'], sort: ['body'] } }),
      /no order/
    )
  })

  test('hold the columns a list row has, which list.columns is a part of', () => {
    const item = itemOf()
    assert.deepEqual(item.list.columns, ['name', 'qty'])
    assert.ok(item.listColumns.includes('email'))
    assert.deepEqual(item.list.available, item.listColumns)
    assert.ok(item.readColumns.length < item.listColumns.length)
  })
})

describe('the description of what a list can do', () => {
  test('names the operators of each field by its type', () => {
    const fields = Object.fromEntries(
      describeItem().fields.map((f) => [f.name, f])
    )
    assert.deepEqual(fields.name!.filterable, [
      'equals',
      'not',
      'in',
      'notIn',
      'contains',
      'startsWith',
      'isEmpty',
    ])
    assert.deepEqual(fields.email!.filterable, [
      'equals',
      'not',
      'in',
      'notIn',
      'contains',
      'isEmpty',
    ])
    assert.deepEqual(fields.site!.filterable, fields.email!.filterable)
    assert.deepEqual(fields.body!.filterable, ['isEmpty'])
    assert.deepEqual(fields.photo!.filterable, ['isEmpty'])
    for (const numeric of ['qty', 'price', 'day', 'createdAt']) {
      assert.deepEqual(
        fields[numeric]!.filterable,
        [
          'equals',
          'not',
          'in',
          'notIn',
          'gt',
          'gte',
          'lt',
          'lte',
          'between',
          'isEmpty',
        ],
        numeric
      )
    }
    assert.deepEqual(fields.done!.filterable, ['equals', 'not', 'isEmpty'])
    assert.deepEqual(fields.kind!.filterable, [
      'equals',
      'not',
      'in',
      'notIn',
      'isEmpty',
    ])
    assert.deepEqual(fields.topicId!.filterable, [
      'equals',
      'not',
      'in',
      'notIn',
      'isEmpty',
    ])
  })

  test('says which fields sort, and leaves the rest without', () => {
    const fields = Object.fromEntries(
      describeItem().fields.map((f) => [f.name, f])
    )
    assert.equal(fields.name!.sortable, true)
    assert.equal(fields.qty!.sortable, true)
    assert.equal(fields.topicId!.sortable, true)
    assert.equal(fields.body!.sortable, undefined)
    assert.equal(fields.photo!.sortable, undefined)
  })

  test('has no operator for a field the collection does not filter', () => {
    const fields = describeItem({
      list: { columns: ['name'], filter: false, sort: ['name'] },
    }).fields
    assert.equal(fields.find((f) => f.name === 'name')!.filterable, undefined)
    assert.equal(fields.find((f) => f.name === 'name')!.sortable, true)
  })

  test('lists every field a row holds, and the system fields', () => {
    const description = describeItem()
    assert.deepEqual(
      description.fields.map((f) => f.name).sort(),
      [...description.list.available].sort()
    )
    assert.deepEqual(
      description.system!.map(({ name, kind, label, input }) => ({
        name,
        kind,
        label,
        input,
      })),
      [
        { name: 'id', kind: 'id', label: 'Reference number', input: 'number' },
        {
          name: 'createdAt',
          kind: 'created',
          label: 'Created',
          input: 'datetime',
        },
        {
          name: 'updatedAt',
          kind: 'updated',
          label: 'Updated',
          input: 'datetime',
        },
      ]
    )
    assert.deepEqual(description.system![0]!.filterable, [
      'equals',
      'not',
      'in',
      'notIn',
      'gt',
      'gte',
      'lt',
      'lte',
      'between',
    ])
    assert.equal(description.system![0]!.sortable, true)
  })

  test('has only the reference number when the table has no time columns', () => {
    const { collections } = buildCollectionsModel({
      declaration: { topic: declaration().topic },
      tables: tables(),
      buckets: [],
    })
    assert.deepEqual(
      describeCollectionsModel({ collections })[0]!.system!.map((s) => s.kind),
      ['id']
    )
  })

  test('is accepted by the output schema', async () => {
    const { DescribeCollectionOutput } = await load(
      'schemas.ts',
      serializeCollectionSchemas(build())
    )
    const collections = JSON.parse(
      JSON.stringify(describeCollectionsModel(build()))
    )
    assert.deepEqual(DescribeCollectionOutput.parse({ collections }), {
      collections,
    })
  })
})

describe('the list input', () => {
  let input: { safeParse: (v: unknown) => { success: boolean } }
  let output: { safeParse: (v: unknown) => { success: boolean } }
  before(async () => {
    const schemas = await load(
      'schemas.ts',
      serializeCollectionSchemas(build())
    )
    input = schemas.ListCollectionItemInput
    output = schemas.ListCollectionItemOutput
  })
  const ok = (value: unknown) => input.safeParse(value).success
  const leaf = (column: string, operator: string, value: unknown) => ({
    filter: { [column]: { [operator]: value } },
  })

  test('takes each operator on the types that have it', () => {
    const accepted: [string, string, unknown][] = [
      ['name', 'contains', '100% sure'],
      ['name', 'startsWith', 'Les'],
      ['name', 'not', 'x'],
      ['name', 'notIn', ['x', 'y']],
      ['name', 'isEmpty', true],
      ['email', 'contains', '@example'],
      ['site', 'contains', 'https'],
      ['qty', 'between', [1, 10]],
      ['qty', 'not', 3],
      ['createdAt', 'between', ['2026-01-01', '2026-02-01T10:00:00Z']],
      ['day', 'between', ['2026-01-01', '2026-02-01']],
      ['done', 'not', true],
      ['kind', 'notIn', ['a']],
      ['topicId', 'in', ['t-1']],
      ['topicId', 'isEmpty', false],
      ['body', 'isEmpty', true],
      ['photo', 'isEmpty', false],
    ]
    for (const [column, operator, value] of accepted) {
      assert.ok(ok(leaf(column, operator, value)), `${column} ${operator}`)
    }
  })

  test('refuses an operator a type does not have', () => {
    const refused: [string, string, unknown][] = [
      ['body', 'contains', 'x'],
      ['body', 'equals', 'x'],
      ['photo', 'in', ['k']],
      ['email', 'startsWith', 'a'],
      ['qty', 'contains', '1'],
      ['done', 'in', [true]],
      ['kind', 'contains', 'a'],
      ['topicId', 'contains', 'a'],
      ['name', 'between', ['a', 'b']],
      ['qty', 'between', [1]],
      ['qty', 'between', [1, 2, 3]],
      ['name', 'isEmpty', 'yes'],
      ['phone', 'equals', 'x'],
      ['token', 'equals', 'x'],
      ['meta', 'equals', 'x'],
    ]
    for (const [column, operator, value] of refused) {
      assert.ok(!ok(leaf(column, operator, value)), `${column} ${operator}`)
    }
  })

  test('limits a list of values to 100, a contains to 200 characters, a filter to 20 leaves and a sort to 2 columns', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`)
    assert.ok(ok(leaf('name', 'in', many(100))))
    assert.ok(!ok(leaf('name', 'in', many(101))))
    assert.ok(ok(leaf('name', 'notIn', many(100))))
    assert.ok(!ok(leaf('name', 'notIn', many(101))))
    assert.ok(!ok(leaf('name', 'in', [])))
    assert.ok(ok(leaf('name', 'contains', 'x'.repeat(200))))
    assert.ok(!ok(leaf('name', 'contains', 'x'.repeat(201))))
    assert.ok(!ok(leaf('name', 'startsWith', 'x'.repeat(201))))
    const one = { name: { equals: 'a' } }
    assert.ok(ok({ filter: Array.from({ length: 20 }, () => one) }))
    assert.ok(!ok({ filter: Array.from({ length: 21 }, () => one) }))
    const asc = (column: string) => ({ column, direction: 'asc' })
    assert.ok(ok({ sort: [asc('name'), asc('qty')] }))
    assert.ok(!ok({ sort: [asc('name'), asc('qty'), asc('email')] }))
    assert.ok(!ok({ sort: [asc('body')] }))
    assert.ok(!ok({ sort: [asc('phone')] }))
  })

  test('is answered with the matching count beside the cursor', () => {
    assert.ok(
      output.safeParse({ rows: [], nextCursor: null, totalCount: 0 }).success
    )
    assert.ok(!output.safeParse({ rows: [], nextCursor: null }).success)
  })
})

/** SQLite through bun's driver, in the shape Kysely's dialect asks for. */
const sqlite = (plugins: any[] = []) => {
  const raw = new Database(':memory:')
  const driver = {
    close() {},
    prepare(query: string) {
      const statement = raw.prepare(query)
      return {
        reader: /^\s*(select|with|pragma)/i.test(query),
        all: (p: unknown[]) => statement.all(...(p as any[])),
        run: (p: unknown[]) => {
          const r = statement.run(...(p as any[]))
          return { changes: r.changes, lastInsertRowid: r.lastInsertRowid }
        },
        iterate: (p: unknown[]) => statement.iterate(...(p as any[])),
      }
    },
  }
  return {
    raw,
    db: new Kysely<any>({
      dialect: new SqliteDialect({ database: driver as any }),
      plugins,
    }),
  }
}

type Runtime = Record<string, (...args: any[]) => any>
let runtime: Runtime
before(async () => {
  runtime = await load(
    'collection-runtime.gen.ts',
    serializeCollectionRuntime({ errorLeaf: '@pikku/core/errors' })
  )
})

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
    let query = db.selectFrom('item').select('id')
    for (const condition of runtime.collectionConditions!(filter, KINDS)) {
      query = query.where(runtime.collectionFilter!(db, condition, KINDS))
    }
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
      await ids([{ qty: { gte: 5 } }, { name: { contains: 'sure' } }]),
      [1, 2]
    )
  })

  test('a condition counts what it matches', async () => {
    const query = db
      .selectFrom('item')
      .where(
        runtime.collectionFilter!(
          db,
          { column: 'qty', operator: 'gt', value: 4 },
          KINDS
        )
      )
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
  const kinds = { name: 'string', qty: 'number' } as const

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
    const ids = async (column: string, operator: string, value: unknown) =>
      (
        await run(
          db
            .selectFrom('item')
            .select('id')
            .where(
              runtime.collectionFilter!(db, { column, operator, value }, kinds)
            )
            .orderBy('id')
        )
      ).map((r) => r.id)
    assert.deepEqual(await ids('name', 'contains', '0%'), [5])
    assert.deepEqual(await ids('name', 'startsWith', 'lesson'), [1, 2, 3])
    assert.deepEqual(await ids('name', 'isEmpty', true), [4, 6])
    assert.deepEqual(await ids('qty', 'between', [2, 5]), [3, 5, 6])
    assert.deepEqual(await ids('qty', 'not', 3), [1, 2, 4, 5, 6])
    assert.deepEqual(await ids('qty', 'notIn', [3, 10]), [2, 4, 5, 6])
  })
})
