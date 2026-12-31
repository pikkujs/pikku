import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { validateAndBuildCacheDefinitionsMeta } from '../../src/cache/validate-cache-definitions.js'

/**
 * The inspector keys a cache's schema as `CacheSchema_<prefix>`; a lookup
 * merged from another package can name the same prefix under its own key.
 */
const lookup = new Map([
  [
    'CacheSchema_items',
    { variableName: 'ItemsSchema', sourceFile: '/app/src/items.ts' },
  ],
  [
    'addon:CacheSchema_items',
    { variableName: 'ItemsSchema', sourceFile: '/app/src/items.ts' },
  ],
  [
    'other:CacheSchema_items',
    { variableName: 'OtherSchema', sourceFile: '/app/src/other.ts' },
  ],
])

describe('validateAndBuildCacheDefinitionsMeta', () => {
  test('a prefix may have the same name as an Object property', () => {
    const defs = ['constructor', '__proto__'].map((prefix) => ({
      prefix,
      ttl: 60,
      schema: 'CacheSchema_items',
      sourceFile: 'app.ts',
    }))
    const result = validateAndBuildCacheDefinitionsMeta(defs, lookup)
    assert.deepEqual(Object.keys(result), ['constructor', '__proto__'])
    assert.equal(Object.getPrototypeOf(result), Object.prototype)
    assert.equal(result['__proto__']!.ttl, 60)
    assert.throws(
      () =>
        validateAndBuildCacheDefinitionsMeta(
          [...defs, { ...defs[0]!, ttl: 100 }],
          lookup
        ),
      /different ttls/
    )
  })

  test('keys the declarations by prefix', () => {
    const meta = validateAndBuildCacheDefinitionsMeta(
      [
        {
          prefix: 'items',
          ttl: 300,
          schema: 'CacheSchema_items',
          sourceFile: 'a.ts',
        },
      ],
      lookup
    )
    assert.deepEqual(meta, {
      items: {
        prefix: 'items',
        ttl: 300,
        schema: 'CacheSchema_items',
        description: undefined,
        sourceFile: 'a.ts',
      },
    })
  })

  test('the same prefix twice with the same schema and ttl is one cache', () => {
    const meta = validateAndBuildCacheDefinitionsMeta(
      [
        {
          prefix: 'items',
          ttl: 300,
          schema: 'CacheSchema_items',
          sourceFile: 'a.ts',
        },
        {
          prefix: 'items',
          ttl: 300,
          schema: 'addon:CacheSchema_items',
          sourceFile: 'b.ts',
        },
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
            {
              prefix: 'items',
              ttl: 300,
              schema: 'CacheSchema_items',
              sourceFile: 'a.ts',
            },
            {
              prefix: 'items',
              ttl: 300,
              schema: 'other:CacheSchema_items',
              sourceFile: 'b.ts',
            },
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
            {
              prefix: 'items',
              ttl: 300,
              schema: 'CacheSchema_items',
              sourceFile: 'a.ts',
            },
            {
              prefix: 'items',
              ttl: 60,
              schema: 'CacheSchema_items',
              sourceFile: 'b.ts',
            },
          ],
          lookup
        ),
      /different ttls/
    )
  })
})
