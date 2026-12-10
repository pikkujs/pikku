import { strict as assert } from 'node:assert'
import { describe, test } from 'node:test'
import { strictObjects } from '../../src/codemods/strict-objects.js'

const run = (source: string) => strictObjects.transform(source, 'f.ts')

describe('strict-objects codemod', () => {
  test('rewrites an exported Input schema at every depth, across chained calls', () => {
    const source = `export const BookInput = z
  .object({
    stay: z.object({ ends: z.coerce.date() }),
    tags: z.array(z.object({ name: z.string() })),
  })
  .refine((v) => true, 'ok')
`
    const out = run(source)
    assert.equal(out.match(/\.strictObject\(/g)?.length, 3)
    assert.ok(!/\.object\(/.test(out))
  })

  test('leaves outputs, other schemas and loose objects alone', () => {
    const source = `export const BookOutput = z.object({ a: z.string() })
const Shared = z.object({ b: z.string() })
export const LooseInput = z.looseObject({ c: z.string() })
export const AInput = z.object({ d: z.string() })
export const AOutput = z.object({ e: z.string() })
`
    const out = run(source)
    assert.ok(out.includes('BookOutput = z.object('))
    assert.ok(out.includes('Shared = z.object('))
    assert.ok(out.includes('z.looseObject('))
    assert.ok(out.includes('AInput = z.strictObject('))
    assert.ok(out.includes('AOutput = z.object('))
  })

  test('takes any exported schema with input in its name', () => {
    const out = run(
      'export const greetInputSchema = z.object({ a: z.string() })\nexport const greetOutputSchema = z.object({ b: z.string() })\n'
    )
    assert.ok(out.includes('greetInputSchema = z.strictObject('))
    assert.ok(out.includes('greetOutputSchema = z.object('))
  })

  test('is safe to run again', () => {
    const once = run('export const XInput = z.object({ a: z.string() })\n')
    assert.equal(run(once), once)
  })
})
