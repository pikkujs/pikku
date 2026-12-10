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
          { path: ['a', 'b'], rule: 'type' },
        ])
        return true
      }
    )
  })

  test('names the rule each value broke', async () => {
    const refused = await parseInput(
      z.object({
        a: z.string(),
        n: z.number().min(3),
        s: z.string().min(2).max(4),
        e: z.string().email(),
        k: z.enum(['x', 'y']),
        t: z.number(),
      }),
      { n: 1, s: 'x', e: 'nope', k: 'z', t: 'text' }
    ).catch((error) => error)
    assert.deepEqual(refused.payload.fields, [
      { path: ['a'], rule: 'required' },
      { path: ['n'], rule: 'minimum', limit: 3 },
      { path: ['s'], rule: 'minLength', limit: 2 },
      { path: ['e'], rule: 'format' },
      { path: ['k'], rule: 'enum' },
      { path: ['t'], rule: 'type' },
    ])
  })

  test('runs a default per call, at the top and nested', async () => {
    let n = 0
    const schema = z.object({
      id: z.string().default(() => `id-${++n}`),
      nested: z.object({ size: z.number().default(3) }),
    })
    assert.deepEqual(await parseInput(schema, { nested: {} }), {
      id: 'id-1',
      nested: { size: 3 },
    })
    assert.equal((await parseInput(schema, { nested: {} })).id, 'id-2')
  })

  test('a refinement sees the defaulted data', async () => {
    const schema = z
      .object({ min: z.number().default(5), max: z.number() })
      .refine((v) => v.max >= v.min, 'max below min')
    await assert.rejects(parseInput(schema, { max: 2 }), /max below min/)
    assert.deepEqual(await parseInput(schema, { max: 9 }), { min: 5, max: 9 })
  })

  test('a missing value is required whatever the message says', async () => {
    const refused = await parseInput(
      z.object({
        a: z.string({ error: 'Name needed' }),
        d: z.coerce.date(),
        l: z.array(z.string()).min(2),
      }),
      { l: ['x'] }
    ).catch((error) => error)
    assert.deepEqual(refused.payload.fields, [
      { path: ['a'], rule: 'required' },
      { path: ['d'], rule: 'required' },
      { path: ['l'], rule: 'minLength', limit: 2 },
    ])
  })
})
