import type { CacheDefinitions } from '@pikku/core/cache'
import { validateAndBuildCacheDefinitionsMeta } from '@pikku/core/cache'
import type { SchemaRef } from '@pikku/inspector'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

export interface SerializeCachesOptions {
  definitions: CacheDefinitions
  schemaLookup: Map<string, SchemaRef>
  cachesFile: string
  packageMappings: Record<string, string>
}

export const serializeCachesTypes = ({
  definitions,
  schemaLookup,
  cachesFile,
  packageMappings,
}: SerializeCachesOptions) => {
  const caches = validateAndBuildCacheDefinitionsMeta(definitions, schemaLookup)

  const schemaImports: Map<string, Set<string>> = new Map()
  const mapEntries: string[] = []
  const metaEntries: string[] = []

  for (const [prefix, meta] of Object.entries(caches)) {
    const schemaRef = schemaLookup.get(meta.schema)
    if (!schemaRef) continue
    if (!schemaImports.has(schemaRef.sourceFile)) {
      schemaImports.set(schemaRef.sourceFile, new Set())
    }
    schemaImports.get(schemaRef.sourceFile)!.add(schemaRef.variableName)

    mapEntries.push(
      `  '${prefix}': {\n    input: StandardSchemaV1.InferInput<typeof ${schemaRef.variableName}>\n    output: StandardSchemaV1.InferOutput<typeof ${schemaRef.variableName}>\n  }`
    )
    // Behind a thunk: this file and the one declaring the schema import each
    // other, and reading the schema before that module has initialized throws.
    metaEntries.push(
      `  '${prefix}': { ttl: ${meta.ttl}, schema: () => ${schemaRef.variableName} }`
    )
  }

  const imports: string[] = [
    `export { defineCache } from '@pikku/core/cache'`,
    `import {
  TypedCacheService as CoreTypedCacheService,
  type CacheMeta,
} from '@pikku/core/services'`,
    `import type { CacheService } from '@pikku/core/cache'`,
    `/**
 * Side-effect import of the metadata sidecar, so that tsc emits the .json
 * alongside this file and a host can read an addon's declared caches off disk.
 */
import './pikku-caches-meta.gen.json' with { type: 'json' }`,
  ]

  if (mapEntries.length > 0) {
    imports.push(
      `import type { StandardSchemaV1 } from '@standard-schema/spec'`
    )
  }

  for (const [sourceFile, variableNames] of schemaImports) {
    const importPath = getFileImportRelativePath(
      cachesFile,
      sourceFile,
      packageMappings
    )
    imports.push(
      `import { ${Array.from(variableNames).join(', ')} } from '${importPath}'`
    )
  }

  return `${imports.join('\n')}

/**
 * Every cache this project declares with \`defineCache\`, keyed by prefix:
 * what \`cache.set\` takes (the schema's input) and \`cache.get\` returns (its
 * output).
 */
export interface CachesMap {
${mapEntries.join('\n')}
}

const TYPED_CACHES_META: Record<string, CacheMeta> = {
${metaEntries.join(',\n')}
}

/**
 * The \`cache\` service as this project sees it: each call names a declared
 * cache, so the value is typed and the ttl is the declared one.
 */
export class TypedCacheService extends CoreTypedCacheService<CachesMap> {
  constructor(cache: CacheService | CoreTypedCacheService<any>) {
    super(cache, TYPED_CACHES_META)
  }
}
`
}
