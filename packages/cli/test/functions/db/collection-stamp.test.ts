import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { collectionStampSource } from '../../../src/functions/db/collection-stamp.js'

describe('what a collection write stamps its dates with', () => {
  test('MySQL takes its own clock, not ISO text ending in Z', () => {
    assert.equal(collectionStampSource('mysql'), 'sql`utc_timestamp(3)`')
  })

  test('the other engines take the application clock as ISO text', () => {
    for (const dialect of ['sqlite', 'postgres', undefined] as const) {
      assert.equal(collectionStampSource(dialect), 'new Date().toISOString()')
    }
  })
})
