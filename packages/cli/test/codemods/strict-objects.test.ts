import { strict as assert } from 'node:assert'
import { describe, test } from 'node:test'
import { strictenSchema } from '../../src/codemods/strict-objects.js'

describe('strictenSchema', () => {
  test('rewrites the named schema at every depth, across chained calls', () => {
    const source = `export const BookInput = z
  .object({
    stay: z.object({ ends: z.coerce.date() }),
    tags: z.array(z.object({ name: z.string() })),
  })
  .refine((v) => true, 'ok')
`
    const out = strictenSchema(source, 'BookInput')
    assert.equal(out.match(/\.strictObject\(/g)?.length, 3)
    assert.ok(!/\.object\(/.test(out))
  })

  test('touches only the schema it is told about, whatever it is called', () => {
    const source = `export const greetSchema = z.object({ a: z.string() })
export const BookOutput = z.object({ b: z.string() })
const Other = z.object({ c: z.string() })
export const LooseThing = z.looseObject({ d: z.string() })
`
    const out = strictenSchema(source, 'greetSchema')
    assert.ok(out.includes('greetSchema = z.strictObject('))
    assert.ok(out.includes('BookOutput = z.object('))
    assert.ok(out.includes('Other = z.object('))
    assert.equal(strictenSchema(source, 'LooseThing'), source)
  })

  test('leaves source alone when the schema is not declared there, and is safe to run again', () => {
    const source = 'export const A = z.object({ a: z.string() })\n'
    assert.equal(strictenSchema(source, 'Missing'), source)
    const once = strictenSchema(source, 'A')
    assert.equal(strictenSchema(once, 'A'), once)
  })
})
