import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { collectionStamps } from '../../src/collections/index.js'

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
