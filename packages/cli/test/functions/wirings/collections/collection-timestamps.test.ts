import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withCollectionTimestamps } from '../../../../src/functions/db/collection-timestamps.js'
import { buildCollectionsModel } from '../../../../src/functions/wirings/collections/build-collection-model.js'
import { describeCollectionsModel } from '../../../../src/functions/wirings/collections/collection-description.js'
import { serializeCollectionFunctions } from '../../../../src/functions/wirings/collections/serialize-collection-functions.js'
import { serializeCollectionSchemas } from '../../../../src/functions/wirings/collections/serialize-collection-schemas.js'
import {
  testDeclaration,
  testTables,
} from '../../../../test-fixtures/collections/model-fixtures.js'

type Declaration = Record<string, any>

/** The unit-test tables after the loader has added the dates. */
const build = (change?: (declaration: Declaration, tables: any) => void) => {
  const declaration: Declaration = testDeclaration()
  const tables: any = testTables()
  change?.(declaration, tables)
  return buildCollectionsModel({
    declaration,
    tables: withCollectionTimestamps(tables, Object.keys(declaration)),
    buckets: ['site'],
  })
}

const serialize = (model = build()) =>
  serializeCollectionFunctions(
    model,
    {
      functionLeaf: '#pikku/function',
      authLeaf: '#pikku/auth',
      errorLeaf: '#pikku/error',
      schemas: './collections.schemas.gen.js',
      runtime: './collection-runtime.gen.js',
      stamp: 'new Date().toISOString()',
      checkModule: (module) => `../../../${module.replace(/ts$/, 'js')}`,
    },
    []
  )

const functionSource = (source: string, name: string) => {
  const start = source.indexOf(`export const ${name} = pikkuFunc`)
  assert.notEqual(start, -1, name)
  return source.slice(start, source.indexOf('\n})\n', start))
}

describe('the created and updated dates of a collection', () => {
  test('a table that had none gets both, as read-only system fields', () => {
    const therapist = build().collections.find((c) => c.name === 'therapist')!
    assert.deepEqual(therapist.timestamps, {
      createdAt: 'createdAt',
      updatedAt: 'updatedAt',
    })
    assert.deepEqual(therapist.listColumns, [
      'id',
      'name',
      'createdAt',
      'updatedAt',
    ])
    assert.ok(therapist.readColumns.includes('createdAt'))
    assert.equal(therapist.fields.length, 0)
  })

  test('a list that does not name its columns sorts and filters by the dates too', () => {
    const therapist = build().collections.find((c) => c.name === 'therapist')!
    assert.deepEqual(therapist.list.sort, [
      'id',
      'name',
      'createdAt',
      'updatedAt',
    ])
    assert.ok(therapist.list.filter.includes('createdAt'))
    assert.ok(therapist.list.filter.includes('updatedAt'))
  })

  test('a list that names its columns adds the dates to them', () => {
    const offering = build().collections[0]!
    assert.deepEqual(offering.list.sort, [
      'startsAt',
      'title',
      'createdAt',
      'updatedAt',
    ])
    assert.deepEqual(offering.list.filter, ['status', 'createdAt', 'updatedAt'])
    // What the list shows is still what the declaration says.
    assert.deepEqual(offering.list.columns, [
      'title',
      'status',
      'startsAt',
      'priceMinor',
    ])
  })

  test('[] allows no sort or filter, dates included; initialSort may name a date', () => {
    const none = build((declaration) => {
      declaration.offering.list.sort = []
      declaration.offering.list.filter = []
    }).collections[0]!
    assert.deepEqual(none.list.sort, [])
    assert.deepEqual(none.list.filter, [])
    const opened = build((declaration) => {
      declaration.offering.list.initialSort = [
        { column: 'createdAt', direction: 'desc' },
      ]
    }).collections[0]!
    assert.deepEqual(opened.list.initialSort, [
      { column: 'createdAt', direction: 'desc' },
    ])
  })

  test('a hand-declared column is reused, under whatever casing', () => {
    const { collections } = build((_declaration, tables) => {
      delete tables.offering.columns.updatedAt
      tables.offering.columns.created_at = {
        type: 'timestamp',
        required: true,
      }
      tables.offering.columns.UpdatedAt = { type: 'timestamp' }
    })
    const offering = collections[0]!
    assert.deepEqual(offering.timestamps, {
      createdAt: 'created_at',
      updatedAt: 'UpdatedAt',
    })
    assert.ok(!Object.hasOwn(offering.columns, 'createdAt'))
    assert.ok(!Object.hasOwn(offering.columns, 'updatedAt'))
    assert.equal(offering.columns.created_at!.hasDefault, false)
  })

  test('createdAt in a list names a created_at column', () => {
    const { collections } = build((declaration, tables) => {
      delete tables.offering.columns.updatedAt
      tables.offering.columns.created_at = { type: 'timestamp' }
      declaration.offering.list.columns.push('createdAt')
      declaration.offering.list.sort = ['createdAt']
    })
    const offering = collections[0]!
    assert.ok(offering.list.sort.includes('created_at'))
    assert.ok(!offering.list.sort.includes('createdAt'))
  })

  test('a caller cannot write them, even if the declaration edits them', () => {
    const { collections } = build((declaration) => {
      declaration.offering.edit.updatedAt = true
      declaration.offering.edit.createdAt = true
    })
    const offering = collections[0]!
    assert.ok(
      !offering.fields.some((f) => /At$/.test(f.name) && f.name !== 'startsAt')
    )
    assert.ok(offering.timestamps.updatedAt)
  })

  test('create does not ask for them', () => {
    // Required, and neither edited nor defaulted by the app: still accepted.
    assert.doesNotThrow(() =>
      build((_declaration, tables) => {
        tables.offering.columns.createdAt = {
          type: 'timestamp',
          required: true,
        }
      })
    )
  })

  test('a column that cannot hold a date is refused', () => {
    assert.throws(
      () =>
        build((_declaration, tables) => {
          tables.offering.columns.createdAt = { type: 'integer' }
        }),
      /createdAt.*created date.*must be a timestamp column/s
    )
  })

  test('a declareOnly table that has none keeps none', () => {
    const { collections } = build((declaration, tables) => {
      tables.therapist.declareOnly = true
      void declaration
    })
    const therapist = collections.find((c) => c.name === 'therapist')!
    assert.deepEqual(therapist.timestamps, {})
    assert.deepEqual(therapist.list.sort, ['id', 'name'])
  })

  test('a declareOnly table whose date column cannot hold a date has no system date', () => {
    const { collections } = build((_declaration, tables) => {
      tables.offering.declareOnly = true
      tables.offering.columns.createdAt = { type: 'integer' }
    })
    const offering = collections[0]!
    assert.equal(offering.timestamps.createdAt, undefined)
    assert.ok(!offering.list.sort.includes('createdAt'))
  })

  test('createdAt and created_at in one list are one column named twice', () => {
    assert.throws(
      () =>
        build((declaration, tables) => {
          delete tables.offering.columns.updatedAt
          tables.offering.columns.created_at = { type: 'timestamp' }
          declaration.offering.list.columns.push('created_at')
          declaration.offering.list.filter = ['createdAt', 'created_at']
        }),
      /list\.filter names a column twice/
    )
  })

  test('updatedAt in a filter names an updated_at column', () => {
    const { collections } = build((declaration, tables) => {
      delete tables.offering.columns.updatedAt
      tables.offering.columns.updated_at = { type: 'timestamp' }
      declaration.offering.list.columns.push('updatedAt')
      declaration.offering.list.filter = ['updatedAt']
    })
    const offering = collections[0]!
    assert.ok(offering.list.filter.includes('updated_at'))
    assert.ok(!offering.list.filter.includes('updatedAt'))
  })

  test('describe names them system fields with their own label', () => {
    const [offering] = describeCollectionsModel(build())
    assert.deepEqual(offering!.timestamps, {
      createdAt: 'createdAt',
      updatedAt: 'updatedAt',
    })
    const created = offering!.fields.find((f) => f.name === 'createdAt')!
    assert.equal(created.label, 'Created date')
    assert.equal(created.system, 'createdAt')
    assert.equal(created.input, 'datetime')
    assert.equal(created.editable, false)
    const updated = offering!.fields.find((f) => f.name === 'updatedAt')!
    assert.equal(updated.label, 'Updated date')
    assert.equal(updated.system, 'updatedAt')
    assert.equal(
      offering!.fields.find((f) => f.name === 'title')!.system,
      undefined
    )
  })
})

describe('the generated writes', () => {
  const source = serialize()

  test('create stamps both dates with one instant and update stamps the updated one', () => {
    const create = functionSource(source, 'createCollectionOffering')
    assert.equal(create.match(/new Date\(\)\.toISOString\(\)/g)?.length, 1)
    assert.match(create, /const stamp = new Date\(\)\.toISOString\(\)/)
    assert.match(create, /createdAt: stamp,\s+updatedAt: stamp,/)
    const update = functionSource(source, 'updateCollectionOffering')
    assert.match(update, /updatedAt: new Date\(\)\.toISOString\(\),/)
    assert.doesNotMatch(update, /createdAt:/)
  })

  test('the stamps are written out, with no name map or core helper', () => {
    assert.doesNotMatch(source, /_TIMESTAMPS\b/)
    assert.doesNotMatch(source, /@pikku\/core\/collections/)
  })

  test('a column of another name is stamped under its own name', () => {
    const renamed = serialize(
      build((_declaration, tables) => {
        delete tables.offering.columns.updatedAt
        tables.offering.columns.created_at = { type: 'timestamp' }
        tables.offering.columns.UpdatedAt = { type: 'timestamp' }
      })
    )
    const create = functionSource(renamed, 'createCollectionOffering')
    assert.match(create, /created_at: stamp,\s+UpdatedAt: stamp,/)
    assert.doesNotMatch(create, /\b(createdAt|updatedAt):/)
    const update = functionSource(renamed, 'updateCollectionOffering')
    assert.match(update, /UpdatedAt: new Date\(\)\.toISOString\(\),/)
    assert.doesNotMatch(update, /created_at:/)
  })

  test('a collection with only an updated date stamps only that', () => {
    const model = build()
    model.collections.find((c) => c.name === 'offering')!.timestamps = {
      updatedAt: 'updatedAt',
    }
    const only = serialize(model)
    const create = functionSource(only, 'createCollectionOffering')
    assert.match(create, /updatedAt: stamp,/)
    assert.doesNotMatch(create, /createdAt:/)
  })

  test('a collection without dates stamps nothing', () => {
    const model = build()
    model.collections.find((c) => c.name === 'offering')!.timestamps = {}
    const bare = serialize(model)
    for (const name of [
      'createCollectionOffering',
      'updateCollectionOffering',
    ]) {
      assert.doesNotMatch(functionSource(bare, name), /new Date\(\)|stamp/)
    }
  })

  test('the inputs take neither date, and the rows carry them', async () => {
    const generated = serializeCollectionSchemas(build())
    const input = (name: string) =>
      generated.slice(
        generated.indexOf(`${name} = z.strictObject`),
        generated.indexOf(`${name.replace('Input', 'Output')} =`)
      )
    for (const name of [
      'CreateCollectionOfferingInput',
      'UpdateCollectionOfferingInput',
    ]) {
      assert.ok(input(name).length > 0, name)
      assert.doesNotMatch(input(name), /createdAt|updatedAt: /)
    }
    assert.match(generated, /createdAt: z\.string\(\)/)
  })
})
