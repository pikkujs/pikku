import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import ts from 'typescript'
import { serializeCachesTypes } from '../../../../src/functions/wirings/caches/serialize-caches-types.js'
import type { CacheDefinitions } from '@pikku/core/cache'
import type { SchemaRef } from '@pikku/inspector'

const lookup = new Map([
  [
    'CacheSchema_categories',
    {
      variableName: 'ListCategoriesOutput',
      sourceFile: '/project/src/categories.ts',
    } as SchemaRef,
  ],
])

const serialize = (definitions: CacheDefinitions) =>
  serializeCachesTypes({
    definitions,
    schemaLookup: lookup,
    cachesFile: '/project/.pikku/caches/pikku-caches.gen.ts',
    packageMappings: {},
  })

const parseErrors = (source: string) => {
  const file = ts.createSourceFile(
    'pikku-caches.gen.ts',
    source,
    ts.ScriptTarget.Latest,
    true
  )
  return (file as unknown as { parseDiagnostics: ts.Diagnostic[] })
    .parseDiagnostics
}

const categories: CacheDefinitions = [
  {
    prefix: 'categories',
    ttl: 300,
    schema: 'CacheSchema_categories',
    sourceFile: '/project/src/categories.ts',
  },
]

describe('serializeCachesTypes', () => {
  test('types each prefix by its schema and keeps the ttl in seconds', () => {
    const output = serialize(categories)
    assert.deepEqual(parseErrors(output), [])
    assert.match(
      output,
      /'categories': \{\n    input: StandardSchemaV1\.InferInput<typeof ListCategoriesOutput>\n    output: StandardSchemaV1\.InferOutput<typeof ListCategoriesOutput>\n  \}/
    )
    assert.match(
      output,
      /'categories': \{ ttl: 300, schema: \(\) => ListCategoriesOutput \}/
    )
    assert.match(
      output,
      /import \{ ListCategoriesOutput \} from '\.\.\/\.\.\/src\/categories\.js'/
    )
    assert.match(
      output,
      /class TypedCacheService extends CoreTypedCacheService<CachesMap>/
    )
  })

  test('imports the metadata sidecar so tsc ships it', () => {
    assert.match(
      serialize(categories),
      /import '\.\/pikku-caches-meta\.gen\.json' with \{ type: 'json' \}/
    )
  })

  test('with no declarations it is an empty map that still parses', () => {
    const output = serialize([])
    assert.deepEqual(parseErrors(output), [])
    assert.match(output, /export interface CachesMap \{\s*\}/)
  })

  test('two declarations of one prefix that disagree fail the build', () => {
    assert.throws(
      () => serialize([...categories, { ...categories[0]!, ttl: 60 }]),
      /different ttls/
    )
  })
})
