/**
 * What a list may filter and sort by, from the type of each column: the schema
 * a caller is checked against, the description a screen reads, and the SQL the
 * generated runtime hands the functions. The SQL itself is core's, and is
 * tested there.
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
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

  test('sort a long text and leave a picture out of the sort', () => {
    const { list } = itemOf()
    assert.ok(list.sort.includes('body'))
    assert.ok(!list.sort.includes('photo'))
    assert.ok(list.sort.includes('name'))
    assert.ok(list.sort.includes('topicId'))
  })

  test('a list of columns is all that may be filtered or sorted, true is every column', () => {
    const own = itemOf({
      list: { columns: ['name'], filter: ['qty'], sort: ['qty', 'name'] },
    })
    assert.deepEqual(own.list.filter, ['qty', 'createdAt', 'updatedAt'])
    assert.deepEqual(own.list.sort, ['qty', 'name', 'createdAt', 'updatedAt'])
    const all = itemOf()
    const open = itemOf({
      list: { columns: ['name'], filter: true, sort: true },
    })
    assert.deepEqual([...open.list.filter].sort(), [...all.list.filter].sort())
    assert.deepEqual([...open.list.sort].sort(), [...all.list.sort].sort())
    assert.deepEqual(all.list.initialSort, [])
  })

  test('list.initialSort is the starting order, ascending unless it says desc', () => {
    const { list } = itemOf({
      list: {
        columns: ['name'],
        initialSort: ['name', { column: 'createdAt', direction: 'desc' }],
      },
    })
    assert.deepEqual(list.initialSort, [
      { column: 'name', direction: 'asc' },
      { column: 'createdAt', direction: 'desc' },
    ])
    const described = describeItem({
      list: { columns: ['name'], initialSort: ['name'] },
    })
    assert.deepEqual(described.list.initialSort, [
      { column: 'name', direction: 'asc' },
    ])
  })

  test('refuse a bad initialSort', () => {
    const initial = (initialSort: unknown, more: object = {}) =>
      itemOf({ list: { columns: ['name'], initialSort, ...more } })
    assert.throws(
      () => initial(['name', 'qty', 'email']),
      /more than 2 columns/
    )
    assert.throws(() => initial(['name', 'name']), /twice/)
    assert.throws(() => initial('name'), /must be a list/)
    assert.throws(
      () => initial([{ column: 'name', direction: 'up' }]),
      /must be 'asc' or 'desc'/
    )
    assert.throws(() => initial(['photo']), /'photo', which has no order/)
    assert.throws(() => initial(['phone']), /personal data/)
    assert.throws(() => initial(['nope']), /nope/)
    assert.throws(
      () => initial(['qty'], { sort: ['name'] }),
      /'qty', which list.sort does not let/
    )
  })

  test('refuse the old false, pointing to true or a list', () => {
    for (const key of ['filter', 'sort']) {
      assert.throws(
        () => itemOf({ list: { columns: ['name'], [key]: false } }),
        new RegExp(`list.${key} cannot be false: leave it out or say true`)
      )
    }
  })

  describe('a relation sorts by the title of the record it links', () => {
    /** The topic's title is personal data. */
    const personalTitle = (item: Record<string, unknown> = {}) => {
      const t = tables()
      t.topic.columns.title.security = 'pii'
      const d = declaration(item)
      d.topic.pii = ['title']
      return buildCollectionsModel({
        declaration: d,
        tables: t,
        buckets: ['site'],
      }).collections.find((c) => c.name === 'item')!
    }

    test('stays in the default sort set when the title is not personal', () => {
      assert.ok(itemOf().list.sort.includes('topicId'))
    })

    test('is left out of the default sort set, though it may still be filtered', () => {
      const { list } = personalTitle()
      assert.ok(!list.sort.includes('topicId'))
      assert.ok(list.filter.includes('topicId'))
      assert.ok(
        !personalTitle({
          list: { columns: ['name'], sort: true },
        }).list.sort.includes('topicId')
      )
    })

    test('is refused when list.sort or list.initialSort names it', () => {
      assert.throws(
        () => personalTitle({ list: { columns: ['name'], sort: ['topicId'] } }),
        /list.sort names 'topicId', a relation that sorts by the title .*'title'\) is personal data/
      )
      assert.throws(
        () =>
          personalTitle({
            list: { columns: ['name'], initialSort: ['topicId'] },
          }),
        /list.initialSort names 'topicId', a relation/
      )
    })

    test('is not restricted when the column references a unique column that is not the primary key', () => {
      const t = tables()
      t.topic.columns.title.security = 'pii'
      t.topic.columns.code = { type: 'text', unique: true }
      t.item.columns.ownerCode = { type: 'text', references: 'topic.code' }
      const d = declaration({
        list: { columns: ['name', 'ownerCode'], sort: ['ownerCode'] },
      })
      d.topic.pii = ['title']
      const item = buildCollectionsModel({
        declaration: d,
        tables: t,
        buckets: ['site'],
      }).collections.find((c) => c.name === 'item')!
      assert.ok(item.list.sort.includes('ownerCode'))
    })

    test('is filtered by its key, so naming it in list.filter is fine', () => {
      const { list } = personalTitle({
        list: { columns: ['name'], filter: ['topicId'] },
      })
      assert.deepEqual(list.filter, ['topicId', 'createdAt', 'updatedAt'])
    })
  })

  test('a collection-level pii column that the list does not show is not read for it', () => {
    assert.ok(itemOf().list.available.includes('email'))
    const { list } = itemOf({ pii: ['phone', 'email'] })
    assert.ok(!list.available.includes('email'))
    assert.ok(!list.filter.includes('email'))
    assert.ok(!list.sort.includes('email'))
  })

  test('refuse a personal column in list.search', () => {
    assert.throws(
      () =>
        itemOf({
          list: { columns: ['name', 'phone'], search: ['phone'] },
        }),
      /list.search names 'phone', which is personal data/
    )
  })

  test("an addon's own collection must name its columns, so true is refused", () => {
    for (const key of ['filter', 'sort']) {
      assert.throws(
        () =>
          buildCollectionsModel({
            declaration: declaration({
              list: { columns: ['name'], [key]: true },
            }),
            tables: tables(),
            buckets: ['site'],
            addon: true,
          }),
        new RegExp(`list.${key} cannot be true on an addon's collection`)
      )
    }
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
      () => itemOf({ list: { columns: ['name'], sort: ['photo'] } }),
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
    assert.equal(fields.body!.sortable, true)
    assert.equal(fields.photo!.sortable, undefined)
  })

  test('has no operator for a field the collection does not filter', () => {
    const fields = describeItem({
      list: { columns: ['name'], filter: ['qty'], sort: ['name'] },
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
    assert.ok(ok({ filter: { or: Array.from({ length: 20 }, () => one) } }))
    assert.ok(!ok({ filter: { or: Array.from({ length: 21 }, () => one) } }))
    const asc = (column: string) => ({ column, direction: 'asc' })
    assert.ok(ok({ sort: [asc('name'), asc('qty')] }))
    assert.ok(!ok({ sort: [asc('name'), asc('qty'), asc('email')] }))
    assert.ok(ok({ sort: [asc('body')] }))
    assert.ok(!ok({ sort: [asc('photo')] }))
    assert.ok(!ok({ sort: [asc('phone')] }))
  })

  test('takes and, or and not around the conditions, nested', () => {
    const accepted = [
      { and: [{ qty: { gt: 50 } }, { done: { equals: true } }] },
      { qty: { gt: 1 }, name: { contains: 'x' } },
      { not: { name: { isEmpty: true } } },
      {
        or: [
          { and: [{ qty: { gt: 50 } }, { email: { contains: '@' } }] },
          { and: [{ qty: { lt: 50 } }, { name: { startsWith: 'a' } }] },
        ],
      },
    ]
    for (const filter of accepted)
      assert.ok(ok({ filter }), JSON.stringify(filter))
  })

  test('refuses an unknown column or operator at any depth, and a group that is mixed or empty', () => {
    const refused = [
      { filter: { $where: 'true' } },
      { filter: { and: [{ $where: 'true' }] } },
      { filter: { or: [{ and: [{ nope: { equals: 1 } }] }] } },
      { filter: { not: { or: [{ not: { phone: { equals: 'x' } } }] } } },
      { filter: { or: [{ and: [{ qty: { matches: 1 } }] }] } },
      { filter: { or: [{ and: [{ body: { equals: 'x' } }] }] } },
      { filter: { and: [{ qty: { gt: 1 } }], qty: { lt: 5 } } },
      { filter: { and: [{ qty: { gt: 1 } }], or: [{ qty: { lt: 5 } }] } },
      { filter: { and: [] } },
      { filter: { not: [] } },
      { filter: [{ qty: { gt: 1 } }] },
    ]
    for (const value of refused) assert.ok(!ok(value), JSON.stringify(value))
  })

  test('is answered with the matching count beside the cursor', () => {
    assert.ok(
      output.safeParse({
        rows: [],
        nextCursor: null,
        previewUrls: {},
        totalCount: 0,
      }).success
    )
    assert.ok(
      !output.safeParse({ rows: [], nextCursor: null, previewUrls: {} }).success
    )
  })
})

describe('the generated runtime', () => {
  test('hands the functions the filter, sort and page helpers of @pikku/core/collections', async () => {
    const runtime = await load(
      'collection-runtime.gen.ts',
      serializeCollectionRuntime({ errorLeaf: '@pikku/core/errors' })
    )
    const core = await import('@pikku/core/collections')
    const sql = await import('@pikku/core/collections/sql')
    for (const name of [
      'collectionBasicFilterTree',
      'collectionDatetime',
      'collectionFilterTree',
      'collectionPage',
      'collectionSearchPattern',
    ]) {
      assert.equal(runtime[name], (core as any)[name], name)
    }
    for (const name of ['collectionSort', 'collectionWhere']) {
      assert.equal(runtime[name], (sql as any)[name], name)
    }
  })
})
