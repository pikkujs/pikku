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
  collectionBasicConditions,
  collectionConditions,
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

describe('collectionConditions', () => {
  test('is one condition per operator, for a leaf or a list of leaves', () => {
    assert.deepEqual(collectionConditions(undefined, KINDS), [])
    assert.deepEqual(
      collectionConditions(
        [{ qty: { gte: 1, lte: 5 } }, { name: { contains: 'x' } }],
        KINDS
      ),
      [
        { column: 'qty', operator: 'gte', value: 1 },
        { column: 'qty', operator: 'lte', value: 5 },
        { column: 'name', operator: 'contains', value: 'x' },
      ]
    )
  })

  test('refuses an unknown operator', () => {
    assert.throws(
      () => collectionConditions({ qty: { matches: 1 } }, KINDS),
      (error) =>
        error instanceof UnprocessableContentError &&
        /'matches' is not a filter operator/.test(error.message)
    )
  })

  test('refuses a leaf that names two columns, none, or a column that is not filterable', () => {
    assert.throws(
      () =>
        collectionConditions(
          { qty: { equals: 1 }, name: { equals: 'a' } },
          KINDS
        ),
      /names one column/
    )
    assert.throws(() => collectionConditions([{}], KINDS), /names one column/)
    assert.throws(
      () => collectionConditions({ other: { equals: 1 } }, KINDS),
      /'other' is not valid/
    )
    assert.throws(
      () => collectionConditions({ qty: {} }, KINDS),
      /'qty' is not valid/
    )
    assert.throws(
      () => collectionConditions({ qty: { equals: undefined } }, KINDS),
      /'qty' is not valid/
    )
    // A name that only the prototype has is no column.
    assert.throws(
      () => collectionConditions({ constructor: { equals: 1 } }, KINDS),
      /not valid/
    )
  })

  test('puts the bounds of a between in order', () => {
    assert.deepEqual(
      collectionConditions({ qty: { between: [10, 5] } }, KINDS)[0]!.value,
      [5, 10]
    )
    assert.deepEqual(
      collectionConditions({ qty: { between: [5, 10] } }, KINDS)[0]!.value,
      [5, 10]
    )
  })

  test('puts the bounds of a time in order after reading them as UTC', () => {
    assert.deepEqual(
      collectionConditions(
        { at: { between: ['2026-02-10', '2026-01-10 08:00:00'] } },
        KINDS
      )[0]!.value,
      ['2026-01-10T08:00:00.000Z', '2026-02-10T00:00:00.000Z']
    )
    assert.deepEqual(
      collectionConditions(
        { at: { in: ['2026-01-10T08:00:00+02:00'] } },
        KINDS
      )[0]!.value,
      ['2026-01-10T06:00:00.000Z']
    )
  })

  test('leaves the text of a contains, startsWith and isEmpty as it is', () => {
    assert.deepEqual(
      collectionConditions({ at: { contains: '2026' } }, KINDS)[0]!.value,
      '2026'
    )
    assert.equal(
      collectionConditions({ name: { isEmpty: false } }, KINDS)[0]!.value,
      false
    )
  })

  test('refuses a time that does not exist', () => {
    assert.throws(
      () => collectionConditions({ at: { equals: '2026-02-30' } }, KINDS),
      /is not a date and time/
    )
  })

  test('the basic form is the same conditions', () => {
    assert.deepEqual(
      collectionBasicConditions({ qty: { gt: 1 } }, KINDS),
      collectionConditions({ qty: { gt: 1 } }, KINDS)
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
    for (const bad of ['nope', '2026-13-01', '2026-02-30', '2026-01-10Tx']) {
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
