import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  collectionStamps,
  findCollectionTimestamps,
  withCollectionTimestamps,
} from '../../src/collections/index.js'
import { defineTables } from '../../src/db/index.js'

describe('findCollectionTimestamps', () => {
  test('finds the columns under any casing', () => {
    assert.deepEqual(
      findCollectionTimestamps(['id', 'createdAt', 'updatedAt']),
      {
        createdAt: 'createdAt',
        updatedAt: 'updatedAt',
      }
    )
    assert.deepEqual(findCollectionTimestamps(['id', 'created_at']), {
      createdAt: 'created_at',
    })
    assert.deepEqual(findCollectionTimestamps(['id', 'UpdatedAt']), {
      updatedAt: 'UpdatedAt',
    })
    assert.deepEqual(findCollectionTimestamps(['id', 'name']), {})
  })

  test('prefers the canonical spelling when a table has two', () => {
    assert.equal(
      findCollectionTimestamps(['created_at', 'createdAt']).createdAt,
      'createdAt'
    )
  })
})

describe('withCollectionTimestamps', () => {
  const tables = defineTables({
    post: { columns: { id: { type: 'key', primaryKey: true } } },
    booking: {
      columns: {
        id: { type: 'key', primaryKey: true },
        createdAt: { type: 'timestamp', required: true },
      },
    },
    legacy: {
      declareOnly: true,
      columns: { id: { type: 'key', primaryKey: true } },
    },
    unrelated: { columns: { id: { type: 'key', primaryKey: true } } },
  })
  const result = withCollectionTimestamps(tables, ['post', 'booking', 'legacy'])

  test('adds both columns, not null with a default and an update rule', () => {
    assert.deepEqual(Object.keys(result.post.columns), [
      'id',
      'createdAt',
      'updatedAt',
    ])
    const { createdAt, updatedAt } = result.post.columns as any
    assert.equal(createdAt.type, 'timestamp')
    assert.equal(createdAt.required, true)
    assert.deepEqual(createdAt.default, { now: true })
    assert.equal(createdAt.onUpdate, undefined)
    assert.deepEqual(updatedAt.default, { now: true })
    assert.deepEqual(updatedAt.onUpdate, { now: true })
  })

  test('reuses a column the table declares, and adds only the other', () => {
    const columns = result.booking.columns as any
    assert.deepEqual(Object.keys(columns), ['id', 'createdAt', 'updatedAt'])
    assert.equal(columns.createdAt, (tables.booking.columns as any).createdAt)
  })

  test('reuses a differently spelled column instead of adding a duplicate', () => {
    const spelled = withCollectionTimestamps(
      defineTables({
        note: {
          columns: {
            id: { type: 'key', primaryKey: true },
            created_at: { type: 'timestamp', required: true },
            UpdatedAt: { type: 'timestamp' },
          },
        },
      }),
      ['note']
    )
    assert.deepEqual(Object.keys(spelled.note.columns), [
      'id',
      'created_at',
      'UpdatedAt',
    ])
  })

  test('leaves other tables, declareOnly tables and its input alone', () => {
    assert.equal(result.unrelated, tables.unrelated)
    assert.equal(result.legacy, tables.legacy)
    assert.deepEqual(Object.keys(tables.post.columns), ['id'])
  })
})

describe('collectionStamps', () => {
  const now = new Date('2026-12-05T10:00:00.123Z')
  const columns = { createdAt: 'created_at', updatedAt: 'updatedAt' } as const

  test('a create stamps both columns with the same instant', () => {
    assert.deepEqual(collectionStamps(columns, 'create', now), {
      created_at: '2026-12-05T10:00:00.123Z',
      updatedAt: '2026-12-05T10:00:00.123Z',
    })
  })

  test('an update stamps only the updated date', () => {
    assert.deepEqual(collectionStamps(columns, 'update', now), {
      updatedAt: '2026-12-05T10:00:00.123Z',
    })
  })

  test('stamps nothing for a column the collection does not have', () => {
    assert.deepEqual(collectionStamps({}, 'create', now), {})
  })
})
