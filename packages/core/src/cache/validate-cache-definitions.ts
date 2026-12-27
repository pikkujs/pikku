import type { CacheDefinitions, CacheDefinitionsMeta } from './cache.types.js'
import type { SchemaRefLike } from '../types/core.types.js'

/**
 * Merges the cache declarations the inspector found into meta keyed by prefix.
 * Declarations that share a prefix must use the same schema and ttl.
 *
 * @throws Error when two declarations of one prefix disagree on schema or ttl.
 * @internal Called by the CLI when generating meta.
 */
export function validateAndBuildCacheDefinitionsMeta(
  definitions: CacheDefinitions,
  schemaLookup: Map<string, SchemaRefLike>
): CacheDefinitionsMeta {
  const meta: CacheDefinitionsMeta = {}

  for (const def of definitions) {
    const existing = meta[def.prefix]
    if (!existing) {
      meta[def.prefix] = {
        prefix: def.prefix,
        ttl: def.ttl,
        schema: def.schema,
        description: def.description,
        sourceFile: def.sourceFile,
      }
      continue
    }

    const defSchemaRef = schemaLookup.get(def.schema)
    const existingSchemaRef = schemaLookup.get(existing.schema)
    const sameSchema =
      defSchemaRef && existingSchemaRef
        ? defSchemaRef.variableName === existingSchemaRef.variableName &&
          defSchemaRef.sourceFile === existingSchemaRef.sourceFile
        : def.schema === existing.schema
    if (!sameSchema) {
      throw new Error(
        `Cache '${def.prefix}' is defined with different schemas.\n` +
          `  First definition: ${existing.sourceFile} (schema: ${existingSchemaRef?.variableName ?? existing.schema})\n` +
          `  Second definition: ${def.sourceFile} (schema: ${defSchemaRef?.variableName ?? def.schema})\n` +
          `Caches sharing a prefix must use the same schema.`
      )
    }
    if (def.ttl !== existing.ttl) {
      throw new Error(
        `Cache '${def.prefix}' is defined with different ttls.\n` +
          `  First definition: ${existing.sourceFile} (ttl: ${existing.ttl}s)\n` +
          `  Second definition: ${def.sourceFile} (ttl: ${def.ttl}s)\n` +
          `Caches sharing a prefix must use the same ttl.`
      )
    }
  }

  return meta
}
