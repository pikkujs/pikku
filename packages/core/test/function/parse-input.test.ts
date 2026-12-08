import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { parseInput, withTextDates } from '../../src/function/parse-input.js'

describe('parseInput', () => {
  const text = '2026-01-02T03:04:05.000Z'

  test('accepts a date string that coercion had turned into a Date', async () => {
    const parsed = await parseInput(
      z.object({ at: z.iso.datetime() }),
      { at: new Date(text) },
      { at: text }
    )
    assert.deepEqual(parsed, { at: text })
  })

  test('keeps the Date for a schema that wants one', async () => {
    const parsed = await parseInput(
      z.object({ at: z.date() }),
      { at: new Date(text) },
      { at: text }
    )
    assert.deepEqual(parsed, { at: new Date(text) })
  })

  test('takes date strings for a schema that wants Dates, at any depth', async () => {
    const schema = z.object({
      at: z.date(),
      list: z.array(z.object({ at: z.date() })),
      text: z.iso.datetime(),
    })
    const parsed = await parseInput(
      schema,
      { at: text, list: [{ at: text }], text: new Date(text) },
      { at: text, text }
    )
    assert.deepEqual(parsed, {
      at: new Date(text),
      list: [{ at: new Date(text) }],
      text,
    })
  })

  test('converts a date once, and inside a union', async () => {
    const both = z.intersection(
      z.object({ at: z.date() }),
      z.object({ at: z.date() })
    )
    assert.deepEqual(await parseInput(both, { at: text }), {
      at: new Date(text),
    })
    const either = z.object({
      choice: z.union([
        z.object({ at: z.date() }),
        z.object({ other: z.number() }),
      ]),
    })
    assert.deepEqual(await parseInput(either, { choice: { at: text } }), {
      choice: { at: new Date(text) },
    })
  })

  test('converts for one union branch when branches want opposite forms', async () => {
    const schema = z.object({
      choice: z.union([
        z.object({ a: z.date(), b: z.iso.datetime() }),
        z.object({ a: z.iso.datetime(), b: z.date() }),
      ]),
    })
    assert.deepEqual(
      await parseInput(schema, { choice: { a: text, b: text } }),
      {
        choice: { a: new Date(text), b: text },
      }
    )
  })

  test('reports only what is still refused after converting dates', async () => {
    await assert.rejects(
      parseInput(z.object({ at: z.date(), n: z.number() }), {
        at: text,
        n: 'x',
      }),
      (error: any) => {
        assert.deepEqual(error.payload.fields, [
          { path: ['n'], rule: 'invalid' },
        ])
        return true
      }
    )
  })

  test('does not read other strings as dates', async () => {
    await assert.rejects(parseInput(z.object({ at: z.date() }), { at: '1' }), {
      name: 'UnprocessableContentError',
    })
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

describe('withTextDates', () => {
  test('puts back only the text coercion turned into a Date', () => {
    const at = '2026-01-02T03:04:05.000Z'
    const own = new Date(at)
    assert.deepEqual(
      withTextDates({ at: new Date(at), own, n: 2 }, { at, own, n: '2' }),
      { at, own, n: 2 }
    )
  })
})
