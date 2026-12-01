import type { FunctionsMeta } from '../../function/function-meta.types.js'
import type { ApiCatalogueEntry } from './virtual-user.types.js'

/** A generated JSON schema, keyed by the name the function meta refers to. */
export type SchemaMap = Record<string, Record<string, unknown> | undefined>

const topLevelKeys = (
  schema: Record<string, unknown> | undefined
): string[] | undefined => {
  const properties = schema?.properties
  if (!properties || typeof properties !== 'object') return undefined
  const keys = Object.keys(properties as Record<string, unknown>)
  return keys.length ? keys : undefined
}

/**
 * Every RPC a virtual user could reach, read off the meta a project already
 * generates.
 *
 * Nothing here is new authoring, which is the whole point: the scopes, the
 * `readonly` flags, the approval gates and the schemas were written for other
 * reasons, and a virtual user is another reader of them. A project that has
 * never heard of virtual users already ships everything one needs.
 */
export const deriveCatalogue = (
  functions: FunctionsMeta,
  schemas: SchemaMap = {}
): ApiCatalogueEntry[] => {
  const entries: ApiCatalogueEntry[] = []
  for (const [name, meta] of Object.entries(functions ?? {})) {
    // knowledge: decisions/security/a-virtual-user-is-never-offered-a-step-that-would-forge-its-own-oracle.md
    if (meta.scenario || meta.scenarioStep || meta.scenarioStepKind) continue
    // knowledge: decisions/internals/only-exposed-functions-enter-a-virtual-user-catalogue.md
    if (meta.expose !== true) continue
    // A virtual user is not offered the machinery that runs virtual users. A
    // virtual user whose role carries `virtualUser:*` would otherwise be able to
    // start further runs, read every run's findings — an adversarial run's
    // transcript is working exploits against this same app — and put a virtual user
    // on a schedule that outlives it. Same reasoning as the scenario-step rule
    // above: the tool is about the run, not about the product being explored.
    if (meta.scopes?.some((scope) => scope.split(':')[0] === 'virtualUser')) {
      continue
    }

    const inputSchema = meta.inputSchemaName
      ? schemas[meta.inputSchemaName]
      : undefined
    const outputSchema = meta.outputSchemaName
      ? schemas[meta.outputSchemaName]
      : undefined

    entries.push({
      name,
      description: meta.description ?? meta.summary ?? meta.title,
      readonly: meta.readonly,
      approvalRequired: meta.approvalRequired,
      scopes: meta.scopes?.length ? [...new Set(meta.scopes)] : undefined,
      tags: meta.tags?.length ? meta.tags : undefined,
      inputKeys: topLevelKeys(inputSchema),
      outputKeys: topLevelKeys(outputSchema),
      inputSchema,
      outputSchema,
    })
  }
  return entries
}
