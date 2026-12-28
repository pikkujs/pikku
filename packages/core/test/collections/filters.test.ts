/**
 * What a list request may do, apart from any database: the conditions a filter
 * becomes, the operators and defaults by the type of a column, and the page.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { UnprocessableContentError } from '../../src/errors/errors.js'
import {
  collectionFilterOperatorNames,
  collectionBasicFilterTree,
  collectionFilterTree,
  collectionDatetime,
  collectionFilterOperators,
  collectionLikeText,
  collectionListDefaults,
  collectionListable,
  collectionListSettings,
  collectionPage,
  collectionSearchPattern,
  collectionUnordered,
  collectionUnsortable,
  type CollectionOperandColumn,
  type CollectionValueKind,
} from '../../src/collections/index.js'

const KINDS: Record<string, CollectionValueKind> = {
  name: 'string',
  qty: 'number',
  at: 'datetime',
  done: 'boolean',
}
const COLUMNS = Object.fromEntries(
  Object.entries(KINDS).map(([column, kind]) => [
    column,
    { kind, operators: collectionFilterOperatorNames },
  ])
)

const tree = (filter: unknown) => collectionFilterTree(filter, COLUMNS)
const refused = (filter: unknown, message: RegExp) =>
  assert.throws(
    () => tree(filter),
    (error) =>
      error instanceof UnprocessableContentError && message.test(error.message)
  )

describe('collectionFilterTree', () => {
  test('is no tree for no filter, and a condition for one operator', () => {
    assert.equal(tree(undefined), undefined)
    assert.deepEqual(tree({ qty: { gte: 1 } }), {
      column: 'qty',
      operator: 'gte',
      value: 1,
    })
  })

  test('is an and of the conditions of a leaf that names more', () => {
    assert.deepEqual(
      tree({ qty: { gte: 1, lte: 5 }, name: { contains: 'x' } }),
      {
        and: [
          { column: 'qty', operator: 'gte', value: 1 },
          { column: 'qty', operator: 'lte', value: 5 },
          { column: 'name', operator: 'contains', value: 'x' },
        ],
      }
    )
  })

  test('nests and, or and not', () => {
    assert.deepEqual(
      tree({
        or: [
          { and: [{ qty: { gt: 50 } }, { name: { equals: 'a' } }] },
          { not: { done: { equals: true } } },
        ],
      }),
      {
        or: [
          {
            and: [
              { column: 'qty', operator: 'gt', value: 50 },
              { column: 'name', operator: 'equals', value: 'a' },
            ],
          },
          { not: { column: 'done', operator: 'equals', value: true } },
        ],
      }
    )
  })

  test('refuses an unknown operator, or one the column does not allow', () => {
    refused({ qty: { matches: 1 } }, /'matches' is not a filter operator/)
    const only = {
      qty: { kind: 'number' as const, operators: ['equals' as const] },
    }
    assert.throws(
      () => collectionFilterTree({ qty: { gt: 1 } }, only),
      /'gt' is not a filter operator of 'qty'/
    )
  })

  test('refuses a column that is unknown, empty or only the prototype has', () => {
    refused({ other: { equals: 1 } }, /'other' is not valid/)
    refused({ qty: {} }, /'qty' is not valid/)
    refused({ qty: { equals: undefined } }, /'qty' is not valid/)
    refused({ qty: 5 }, /'qty' is not valid/)
    refused({ constructor: { equals: 1 } }, /not valid/)
    refused({}, /names a column/)
  })

  test('refuses a key that is no column: $where and a name written as SQL', () => {
    refused({ $where: '1=1' }, /'\$where' is not valid/)
    refused({ and: [{ $where: 'true' }] }, /'\$where' is not valid/)
    refused(
      { or: [{ and: [{ 'qty" = 1; drop table item; --': { equals: 1 } }] }] },
      /is not valid/
    )
  })

  test('refuses a group beside a column or another group', () => {
    refused({ and: [{ qty: { gt: 1 } }], qty: { lt: 5 } }, /cannot sit beside/)
    refused(
      { and: [{ qty: { gt: 1 } }], or: [{ qty: { lt: 5 } }] },
      /cannot sit beside/
    )
  })

  test('refuses an empty group and one that is no list', () => {
    refused({ and: [] }, /needs at least one entry/)
    refused({ or: [] }, /needs at least one entry/)
    refused({ or: { qty: { gt: 1 } } }, /needs at least one entry/)
    refused({ not: {} }, /names a column/)
    refused({ not: [] }, /is an object/)
    refused([{ qty: { gt: 1 } }], /is an object/)
  })

  test('refuses a value of the wrong type', () => {
    refused({ qty: { equals: '5' } }, /not a number/)
    refused({ qty: { equals: Infinity } }, /not a number/)
    refused({ name: { equals: 5 } }, /not a string/)
    refused({ done: { equals: 'true' } }, /not a boolean/)
    refused({ qty: { in: [] } }, /takes a list/)
    refused({ qty: { in: 5 } }, /takes a list/)
    refused({ qty: { between: [1] } }, /takes two values/)
    refused({ name: { isEmpty: 'yes' } }, /not a boolean/)
    refused({ name: { contains: 5 } }, /not a string/)
  })

  test('keeps a value that looks like SQL as plain text', () => {
    assert.deepEqual(tree({ name: { equals: "x'; drop table item; --" } }), {
      column: 'name',
      operator: 'equals',
      value: "x'; drop table item; --",
    })
  })

  describe('caps', () => {
    const leaf = { qty: { gt: 1 } }
    const nested = (depth: number): unknown =>
      depth === 0 ? leaf : { not: nested(depth - 1) }

    test('groups nest 3 deep', () => {
      assert.ok(tree(nested(3)))
      assert.ok(tree({ or: [{ and: [{ not: leaf }] }] }))
      refused(nested(4), /more than 3 deep/)
      refused(
        { or: [{ and: [{ or: [{ and: [leaf] }] }] }] },
        /more than 3 deep/
      )
    })

    test('a filter has 20 conditions', () => {
      const many = (count: number) => ({
        or: Array.from({ length: count }, () => leaf),
      })
      assert.ok(tree(many(20)))
      refused(many(21), /more than 20 conditions/)
      refused(
        {
          qty: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i, 1])),
        },
        /is not a filter operator|more than 20/
      )
    })

    test('a filter has 100 values', () => {
      const values = (count: number) => ({
        qty: { in: Array.from({ length: count }, (_, i) => i) },
      })
      assert.ok(tree(values(100)))
      refused(values(101), /more than 100 values/)
      refused(
        {
          or: [values(60), values(60)],
        },
        /more than 100 values/
      )
    })

    test('a text has 200 characters', () => {
      assert.ok(tree({ name: { equals: 'x'.repeat(200) } }))
      refused({ name: { equals: 'x'.repeat(201) } }, /over 200 characters/)
      refused({ name: { in: ['x'.repeat(201)] } }, /over 200 characters/)
    })
  })

  test('puts the bounds of a between in order', () => {
    assert.deepEqual(
      (tree({ qty: { between: [10, 5] } }) as any).value,
      [5, 10]
    )
    assert.deepEqual(
      (tree({ qty: { between: [5, 10] } }) as any).value,
      [5, 10]
    )
  })

  test('puts the bounds of a time in order after reading them as UTC', () => {
    assert.deepEqual(
      (tree({ at: { between: ['2026-02-10', '2026-01-10 08:00:00'] } }) as any)
        .value,
      ['2026-01-10T08:00:00.000Z', '2026-02-10T00:00:00.000Z']
    )
    assert.deepEqual(
      (tree({ at: { in: ['2026-01-10T08:00:00+02:00'] } }) as any).value,
      ['2026-01-10T06:00:00.000Z']
    )
  })

  test('leaves the text of a contains, startsWith and isEmpty as it is', () => {
    assert.deepEqual((tree({ at: { contains: '2026' } }) as any).value, '2026')
    assert.equal((tree({ name: { isEmpty: false } }) as any).value, false)
  })

  test('refuses a time that does not exist', () => {
    refused({ at: { equals: '2026-02-30' } }, /is not a date and time/)
  })

  test('a basic tree enforces the addon operators throughout a full column definition', () => {
    const fullOnly = [
      { qty: { between: [10, 5] } },
      { qty: { not: 1 } },
      { qty: { notIn: [1, 2] } },
      { name: { contains: 'x' } },
      { name: { startsWith: 'x' } },
      { name: { isEmpty: true } },
    ]
    for (const leaf of fullOnly) {
      const filter = { and: [{ qty: { equals: 1 } }, { not: leaf }] }
      assert.ok(tree(filter))
      assert.throws(
        () => collectionBasicFilterTree(filter, COLUMNS),
        UnprocessableContentError
      )
    }
    const basic = {
      qty: { equals: 1, in: [1, 2], gt: 0, gte: 0, lt: 2, lte: 2 },
    }
    assert.deepEqual(collectionBasicFilterTree(basic, COLUMNS), tree(basic))
    assert.throws(
      () =>
        collectionBasicFilterTree(
          { qty: { gt: 1 } },
          { qty: { kind: 'number', operators: ['equals'] } }
        ),
      UnprocessableContentError
    )
  })

  test('the basic form is the same tree', () => {
    assert.deepEqual(
      collectionBasicFilterTree({ qty: { gt: 1 } }, COLUMNS),
      tree({ qty: { gt: 1 } })
    )
  })
})

describe('collectionDatetime', () => {
  test('reads a time without a zone as UTC', () => {
    assert.equal(collectionDatetime('2026-01-10'), '2026-01-10T00:00:00.000Z')
    assert.equal(
      collectionDatetime('2026-01-10 08:30'),
      '2026-01-10T08:30:00.000Z'
    )
    assert.equal(
      collectionDatetime('2026-01-10T08:30:00+0100'),
      '2026-01-10T07:30:00.000Z'
    )
    assert.equal(
      collectionDatetime('2026-01-10T08:30:00+01'),
      '2026-01-10T07:30:00.000Z'
    )
  })

  test('refuses what is no time with the error the project answers with', () => {
    for (const bad of [
      'nope',
      '2026-13-01',
      '2026-02-30',
      '2026-01-10Tx',
      '2026-01-10T',
      '2026-01-10 ',
      '2026-01-10T+02:00',
      '2026-01-10 Z',
    ]) {
      assert.throws(
        () => collectionDatetime(bad),
        (error) => error instanceof UnprocessableContentError,
        bad
      )
    }
  })
})

describe('search text', () => {
  test('takes % _ and the escape character as plain characters', () => {
    assert.equal(collectionLikeText('100%_!'), '100!%!_!!')
    assert.equal(collectionSearchPattern('a_b'), '%a!_b%')
  })
})

describe('collectionPage', () => {
  test('is 20 by default, between 1 and 100, from the cursor', () => {
    assert.deepEqual(collectionPage({}), { limit: 20, offset: 0 })
    assert.deepEqual(collectionPage({ limit: 0 }), { limit: 1, offset: 0 })
    assert.deepEqual(collectionPage({ limit: 500, cursor: '40' }), {
      limit: 100,
      offset: 40,
    })
  })
})

describe('collectionFilterOperators', () => {
  const column = (
    valueKind: CollectionValueKind,
    more: Partial<CollectionOperandColumn> = {}
  ): CollectionOperandColumn => ({
    family: valueKind === 'string' ? 'text' : 'integer',
    valueKind,
    primaryKey: false,
    ...more,
  })
  const ORDERED = [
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
  ]

  test('has every operator the filter schema names', () => {
    const all = new Set<string>([
      ...collectionFilterOperators(column('string')),
      ...ORDERED,
    ])
    assert.deepEqual(
      [...collectionFilterOperatorNames].filter((o) => !all.has(o)),
      []
    )
  })

  test('are ordered ones for a number and a time, and the date text', () => {
    assert.deepEqual(collectionFilterOperators(column('number')), ORDERED)
    assert.deepEqual(collectionFilterOperators(column('datetime')), ORDERED)
    assert.deepEqual(
      collectionFilterOperators(column('string', { format: 'isoDate' })),
      ORDERED
    )
  })

  test('are text ones for text, but not for an email or a url, an enum or a key', () => {
    assert.deepEqual(collectionFilterOperators(column('string')), [
      'equals',
      'not',
      'in',
      'notIn',
      'contains',
      'startsWith',
      'isEmpty',
    ])
    for (const format of ['email', 'url']) {
      assert.deepEqual(
        collectionFilterOperators(column('string', { format })),
        ['equals', 'not', 'in', 'notIn', 'contains', 'isEmpty']
      )
    }
    for (const more of [
      { enum: ['a'] },
      { references: { table: 't', column: 'id' } },
    ]) {
      assert.deepEqual(collectionFilterOperators(column('string', more)), [
        'equals',
        'not',
        'in',
        'notIn',
        'isEmpty',
      ])
    }
    assert.ok(
      !collectionFilterOperators(
        column('string', { primaryKey: true })
      ).includes('isEmpty')
    )
  })

  test('are equality for a boolean, and isEmpty only for text nobody orders', () => {
    assert.deepEqual(collectionFilterOperators(column('boolean')), [
      'equals',
      'not',
      'isEmpty',
    ])
    for (const input of ['longtext', 'richtext', 'image'] as const) {
      assert.deepEqual(collectionFilterOperators(column('string'), input), [
        'isEmpty',
      ])
      assert.ok(collectionUnordered(input))
    }
    assert.ok(!collectionUnsortable('longtext'))
    assert.ok(collectionUnsortable('richtext'))
    assert.ok(collectionUnsortable('image'))
  })

  test('are the basic set for an addon', () => {
    assert.deepEqual(
      collectionFilterOperators(column('boolean'), 'toggle', true),
      ['equals']
    )
    assert.deepEqual(
      collectionFilterOperators(column('string'), 'text', true),
      ['equals', 'in']
    )
    assert.deepEqual(
      collectionFilterOperators(column('number'), 'number', true),
      ['equals', 'in', 'gt', 'gte', 'lt', 'lte']
    )
  })
})

describe('the defaults of a list', () => {
  test('filter by every column but personal data, and sort by those with an order', () => {
    assert.deepEqual(
      collectionListDefaults([
        { name: 'id', personal: false },
        { name: 'name', personal: false, input: 'text' },
        { name: 'phone', personal: true },
        { name: 'body', personal: false, input: 'longtext' },
        { name: 'photo', personal: false, input: 'image' },
      ]),
      { filter: ['id', 'name', 'body', 'photo'], sort: ['id', 'name', 'body'] }
    )
  })

  test('a column nobody named rides along unless it is secret, personal, not plain or json', () => {
    const plain = { form: 'plain', family: 'text' } as const
    assert.ok(collectionListable({ ...plain, security: 'public' }))
    assert.ok(collectionListable(plain))
    assert.ok(!collectionListable({ ...plain, security: 'secret' }))
    assert.ok(!collectionListable({ ...plain, security: 'pii' }))
    assert.ok(!collectionListable({ ...plain, form: 'sealed' }))
    assert.ok(!collectionListable({ ...plain, family: 'json' }))
    assert.ok(!collectionListable({ ...plain, kind: 'json' }))
  })
})

describe('the list settings', () => {
  const available = [
    { name: 'id', personal: false },
    { name: 'name', personal: false, input: 'text' as const },
    { name: 'phone', personal: true },
    { name: 'owner', personal: false, linkedPersonal: 'email' },
    { name: 'body', personal: false, input: 'longtext' as const },
    { name: 'photo', personal: false, input: 'image' as const },
  ]

  test('true or nothing is every eligible column, a list is only those, [] none', () => {
    const all = collectionListSettings({ filter: true }, available)
    assert.deepEqual(all.problems, [])
    assert.deepEqual(all.filter, ['id', 'name', 'owner', 'body', 'photo'])
    assert.deepEqual(all.sort, ['id', 'name', 'body'])
    const named = collectionListSettings(
      { filter: ['name'], sort: [] },
      available
    )
    assert.deepEqual(named, {
      filter: ['name'],
      sort: [],
      initialSort: [],
      problems: [],
    })
  })

  test('system dates are added to a named list, but not to []', () => {
    const dated = [
      ...available,
      { name: 'createdAt', personal: false, input: 'text' as const },
      { name: 'updatedAt', personal: false, input: 'text' as const },
    ]
    const system = ['createdAt', 'updatedAt']
    const named = collectionListSettings(
      {
        filter: ['name'],
        sort: ['name', 'createdAt'],
        initialSort: [{ column: 'updatedAt', direction: 'desc' }],
      },
      dated,
      { system }
    )
    assert.deepEqual(named.problems, [])
    assert.deepEqual(named.filter, ['name', 'createdAt', 'updatedAt'])
    assert.deepEqual(named.sort, ['name', 'createdAt', 'updatedAt'])
    assert.deepEqual(named.initialSort, [
      { column: 'updatedAt', direction: 'desc' },
    ])
    const none = collectionListSettings({ filter: [], sort: [] }, dated, {
      system,
    })
    assert.deepEqual([none.filter, none.sort], [[], []])
    const all = collectionListSettings({}, dated, { system })
    assert.ok(all.sort.includes('createdAt'))
  })

  test('false is a problem', () => {
    const { problems } = collectionListSettings({ sort: false }, available)
    assert.match(problems.join(), /list\.sort cannot be false/)
  })

  test('initialSort takes a column or a column and a direction', () => {
    const { initialSort, problems } = collectionListSettings(
      { initialSort: ['name', { column: 'id', direction: 'desc' }] },
      available
    )
    assert.deepEqual(problems, [])
    assert.deepEqual(initialSort, [
      { column: 'name', direction: 'asc' },
      { column: 'id', direction: 'desc' },
    ])
  })

  test('initialSort refuses a third entry, a repeat, personal data and a column list.sort leaves out', () => {
    const problems = (initialSort: unknown, sort?: unknown) =>
      collectionListSettings({ initialSort, sort }, available).problems.join()
    assert.match(problems(['id', 'name', 'body']), /more than 2/)
    assert.match(problems(['id', { column: 'id' }]), /twice/)
    assert.match(problems(['phone']), /'phone', which is personal data/)
    assert.match(problems(['name'], ['id']), /list\.sort does not let/)
    assert.match(problems(['photo']), /which has no order/)
    assert.match(
      problems([{ column: 'id', direction: 'up' }]),
      /'asc' or 'desc'/
    )
    assert.match(problems('id'), /must be a list/)
  })

  test('a relation whose linked title is personal is not sorted by, but may be filtered', () => {
    assert.match(
      collectionListSettings({ sort: ['owner'] }, available).problems.join(),
      /'owner', a relation .*'email'\) is personal data/
    )
    assert.match(
      collectionListSettings(
        { initialSort: ['owner'] },
        available
      ).problems.join(),
      /'owner', a relation/
    )
    assert.deepEqual(
      collectionListSettings({ filter: ['owner'] }, available).problems,
      []
    )
  })

  test('personal data and columns a list does not show are refused by name', () => {
    const { problems } = collectionListSettings(
      { filter: ['phone', 'ghost'] },
      available
    )
    assert.match(problems[0]!, /'phone', which is personal data/)
    assert.match(problems[1]!, /'ghost', which a list does not show/)
  })

  test('an addon names its columns: true is refused and initialSort is not allowed', () => {
    const addon = { addon: true }
    assert.match(
      collectionListSettings({ sort: true }, available, addon).problems.join(),
      /must name its columns/
    )
    const left = collectionListSettings({}, available, addon)
    assert.deepEqual(
      { filter: left.filter, sort: left.sort, problems: left.problems },
      { filter: [], sort: [], problems: [] }
    )
    assert.match(
      collectionListSettings(
        { initialSort: ['id'] },
        available,
        addon
      ).problems.join(),
      /not allowed on an addon/
    )
  })
})

describe('the collections entry', () => {
  test('does not load Kysely', async () => {
    for (const file of ['index.ts', 'filters.ts']) {
      const source = await readFile(
        new URL(`../../src/collections/${file}`, import.meta.url),
        'utf8'
      )
      assert.doesNotMatch(source, /from 'kysely'/, file)
    }
  })
})

describe('the filterable columns', () => {
  test('are never named and, or or not, which a filter keeps for its groups', () => {
    for (const name of ['and', 'or', 'not']) {
      const { problems } = collectionListSettings({ filter: [name] }, [
        { name, personal: false },
      ])
      assert.deepEqual(problems, [
        `list.filter includes '${name}', which a filter keeps for its groups: name the columns to filter by, without it`,
      ])
      // The default list takes every column, so it meets the name too.
      assert.equal(
        collectionListSettings({}, [{ name, personal: false }]).problems.length,
        1
      )
    }
  })
})
