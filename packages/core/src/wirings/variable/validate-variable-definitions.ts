import { sameSchemaReference } from '../../schema/same-schema-reference.js'
import type {
  VariableDefinitions,
  VariableDefinitionsMeta,
} from './variable.types.js'
import type { SchemaRefLike } from '../../types/core.types.js'

export type { SchemaRefLike }

/**
 * Merges the variable declarations the inspector found into meta keyed by name.
 * Declarations that share a `variableId` must use the same schema.
 *
 * @throws Error when two declarations of one `variableId` disagree on schema.
 * @internal Called by the CLI when generating meta.
 */
export function validateAndBuildVariableDefinitionsMeta(
  definitions: VariableDefinitions,
  schemaLookup: Map<string, SchemaRefLike>
): VariableDefinitionsMeta {
  const meta = new Map<string, VariableDefinitionsMeta[string]>()
  const schemas = new Map<string, { key: string; sourceFile?: string }>()

  for (const def of definitions) {
    // An earlier declaration without a key supplies no schema evidence.
    if (typeof def.schema === 'string' && def.schema) {
      const first = schemas.get(def.variableId)
      if (!first) {
        schemas.set(def.variableId, {
          key: def.schema,
          sourceFile: def.sourceFile,
        })
      } else if (!sameSchemaReference(first.key, def.schema, schemaLookup)) {
        const firstName = schemaLookup.get(first.key)?.variableName ?? first.key
        const secondName =
          schemaLookup.get(def.schema)?.variableName ?? def.schema
        throw new Error(
          `Variable '${def.variableId}' is defined with different schemas.\n` +
            `  First definition: ${first.sourceFile} (schema: ${firstName})\n` +
            `  Second definition: ${def.sourceFile} (schema: ${secondName})\n` +
            `Variables sharing a variableId must use the same schema.`
        )
      }
    }

    if (!meta.has(def.name)) {
      meta.set(def.name, {
        name: def.name,
        displayName: def.displayName,
        description: def.description,
        variableId: def.variableId,
        schema: def.schema,
        optional: def.optional,
        docsUrl: def.docsUrl,
        hostProvided: def.hostProvided,
        sourceFile: def.sourceFile,
      })
    }
  }

  return Object.fromEntries(meta)
}
