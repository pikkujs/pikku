import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { isoDate } from '../src/lib/iso-date.js'

describe('isoDate', () => {
  test('accepts date-only values and timestamps', () => {
    assert.equal(
      isoDate('2026-03-01', 'since').toISOString(),
      '2026-03-01T00:00:00.000Z'
    )
    assert.equal(
      isoDate('2026-03-01T10:20:30.123Z', 'since').toISOString(),
      '2026-03-01T10:20:30.123Z'
    )
    assert.equal(
      isoDate('2026-03-01T10:20:30+02:00', 'since').toISOString(),
      '2026-03-01T08:20:30.000Z'
    )
    assert.ok(isoDate('2024-02-29', 'since'), 'a leap day')
  })

  test('refuses dates the calendar does not have', () => {
    for (const bad of [
      '2026-02-30',
      '2026-02-29',
      '2026-13-01',
      '2026-04-31',
      '2026-03-01T24:00:00Z',
      '2026-03-01T10:61:00Z',
      // A time without a zone would be read in the host's zone.
      '2026-03-01T10:20:30',
      '2026-03-01 10:20',
      'yesterday',
      '',
      '1',
    ]) {
      assert.throws(
        () => isoDate(bad, 'olderThan'),
        /olderThan must be an ISO/,
        bad
      )
    }
  })
})
