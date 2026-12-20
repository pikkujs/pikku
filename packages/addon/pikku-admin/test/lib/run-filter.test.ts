import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { parseRunFilter } from '../../src/lib/run-filter.js'

describe('parseRunFilter', () => {
  test('an AND of distinct fields keeps each one', () => {
    const parsed = parseRunFilter([
      { workflow: 'checkout' },
      { status: { in: ['failed', 'running'] } },
      { since: '2026-03-01' },
    ] as any)
    assert.equal(parsed.workflowName, 'checkout')
    assert.deepEqual(parsed.statuses, ['failed', 'running'])
    assert.equal(parsed.since?.toISOString(), '2026-03-01T00:00:00.000Z')
  })

  test('refuses a field given twice instead of keeping only the last', () => {
    for (const field of [
      [{ status: 'failed' }, { status: 'running' }],
      [{ workflow: 'other' }],
      [{ since: '2026-03-01' }, { since: '2026-04-01' }],
    ]) {
      assert.throws(
        () => parseRunFilter([{ workflow: 'checkout' }, ...field] as any),
        /given more than once/
      )
    }
  })

  test('an empty status list selects nothing rather than everything', () => {
    const parsed = parseRunFilter([
      { workflow: 'checkout' },
      { status: { in: [] } },
    ] as any)
    assert.deepEqual(parsed.statuses, [])
  })
})
