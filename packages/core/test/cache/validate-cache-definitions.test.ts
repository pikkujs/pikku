import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { validateAndBuildCacheDefinitionsMeta } from '../../src/cache/validate-cache-definitions.js'

const lookup = new Map([
  ['s1', { variableName: 'Items', sourceFile: 'types.ts' }],
  ['s1b', { variableName: 'Items', sourceFile: 'types.ts' }],
  ['s2', { variableName: 'Other', sourceFile: 'types.ts' }],
])

describe('validateAndBuildCacheDefinitionsMeta', () => {
  test('keys the declarations by prefix', () => {
    const meta = validateAndBuildCacheDefinitionsMeta(
      [{ prefix: 'items', ttl: 300, schema: 's1', sourceFile: 'a.ts' }],
      lookup
    )
    assert.deepEqual(meta, {
      items: {
        prefix: 'items',
        ttl: 300,
        schema: 's1',
        description: undefined,
        sourceFile: 'a.ts',
      },
    })
  })

  test('the same prefix twice with the same schema and ttl is one cache', () => {
    const meta = validateAndBuildCacheDefinitionsMeta(
      [
        { prefix: 'items', ttl: 300, schema: 's1', sourceFile: 'a.ts' },
        { prefix: 'items', ttl: 300, schema: 's1b', sourceFile: 'b.ts' },
      ],
      lookup
    )
    assert.equal(meta.items!.sourceFile, 'a.ts')
  })

  test('the same prefix with a different schema throws', () => {
    assert.throws(
      () =>
        validateAndBuildCacheDefinitionsMeta(
          [
            { prefix: 'items', ttl: 300, schema: 's1', sourceFile: 'a.ts' },
            { prefix: 'items', ttl: 300, schema: 's2', sourceFile: 'b.ts' },
          ],
          lookup
        ),
      /different schemas/
    )
  })

  test('the same prefix with a different ttl throws', () => {
    assert.throws(
      () =>
        validateAndBuildCacheDefinitionsMeta(
          [
            { prefix: 'items', ttl: 300, schema: 's1', sourceFile: 'a.ts' },
            { prefix: 'items', ttl: 60, schema: 's1', sourceFile: 'b.ts' },
          ],
          lookup
        ),
      /different ttls/
    )
  })
})
