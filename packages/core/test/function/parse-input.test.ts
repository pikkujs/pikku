import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { parseInput } from '../../src/function/parse-input.js'

describe('parseInput', () => {
  test('returns what the schema parsed', async () => {
    assert.deepEqual(
      await parseInput(z.object({ n: z.coerce.number() }), { n: '2' }),
      { n: 2 }
    )
    assert.ok(
      (await parseInput(z.object({ d: z.coerce.date() }), { d: '2026-01-02' }))
        .d instanceof Date
    )
  })

  test('does not read a string as a date for z.date()', async () => {
    await assert.rejects(
      parseInput(z.object({ d: z.date() }), { d: '2026-01-02T00:00:00Z' })
    )
  })

  test('leaves absent data absent for a schema that expects none', async () => {
    assert.equal(await parseInput(z.void(), undefined), undefined)
    assert.deepEqual(
      await parseInput(z.object({ n: z.number().default(1) }), undefined),
      { n: 1 }
    )
  })

  test('reports where the data was refused', async () => {
    await assert.rejects(
      parseInput(z.object({ a: z.object({ b: z.string() }) }), { a: { b: 1 } }),
      (error: any) => {
        assert.equal(error.name, 'UnprocessableContentError')
        assert.deepEqual(error.payload.fields, [
          { path: ['a', 'b'], rule: 'invalid' },
        ])
        return true
      }
    )
  })
})
