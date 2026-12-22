// knowledge: decisions/internals/agent-model-config-stays-a-single-resolution-seam.md
import { pikkuState } from '../../pikku-state.js'
import { ForbiddenError, ServiceUnavailableError } from '../../errors/errors.js'
import { readEnvVariable } from '../../env.js'

/** A feature required of every model bound to an alias. */
export type ModelCapability = 'tools' | 'stream' | 'json_schema'

/** Display metadata and minimum capabilities for a declared alias. */
export interface ModelDefinition {
  name: string
  description: string
  capabilities?: readonly ModelCapability[]
}

/**
 * Declares a model by its export name and the capabilities its binding must support.
 *
 * @example snippet: defineModel
 */
export const defineModel = (definition: ModelDefinition): ModelDefinition =>
  definition

/** Select the current binding or the configured default for an unassigned alias. */
export type AgentModelResolver = (request: {
  agentName: string
  packageName: string | null
  alias: string
  definition: ModelDefinition
}) => Promise<{ model: string; capabilities: readonly ModelCapability[] }>

const isProviderQualified = (model: string) => model.includes('/')

/** `PIKKU_MODEL_ALIASES=cheap:openai/gpt-5-mini,tool:anthropic/claude-sonnet-5` */
const envAliases = (): Record<string, string> => {
  const raw = readEnvVariable('PIKKU_MODEL_ALIASES')
  if (!raw) return {}
  const aliases: Record<string, string> = {}
  for (const entry of raw.split(',')) {
    // First colon only — a model id may contain its own.
    const separator = entry.indexOf(':')
    if (separator === -1) continue
    const alias = entry.slice(0, separator).trim()
    const model = entry.slice(separator + 1).trim()
    if (alias && model) aliases[alias] = model
  }
  return aliases
}

/**
 * Resolves a model name to a concrete `provider/model`. Aliases come from the
 * `models` table in pikku.config.json; a name containing `/` is already
 * concrete. Read from the main package, not the calling addon's — which model
 * a tier points at is the hosting app's decision.
 *
 * @example snippet: resolveModelAlias
 */
export const resolveModelAlias = (model: string): string => {
  if (isProviderQualified(model)) return model

  const generated = pikkuState(null, 'agent', 'modelAliases')
  const override = envAliases()[model]
  const resolved = override ?? generated[model]

  if (!resolved) {
    const known = Object.keys({ ...generated, ...envAliases() }).sort()
    throw new Error(
      `Unknown model alias '${model}'. ` +
        (known.length
          ? `Known aliases: ${known.join(', ')}. `
          : `No aliases are configured. `) +
        `Add it to the "models" table in pikku.config.json, or name a ` +
        `provider-qualified model such as 'openai/gpt-5-mini'.`
    )
  }

  return resolved
}

export function resolveModelConfig(
  _agentName: string,
  agent: { model: string; temperature?: number; maxSteps?: number }
): { model: string; temperature?: number; maxSteps?: number } {
  return {
    model: resolveModelAlias(agent.model),
    temperature: agent.temperature,
    maxSteps: agent.maxSteps,
  }
}

export async function resolveAgentModel(
  agentName: string,
  agent: { model: string; temperature?: number; maxSteps?: number },
  options: {
    packageName: string | null
    resolver?: AgentModelResolver
    override?: string
    tools: boolean
    stream: boolean
    json_schema: boolean
  }
) {
  const { packageName, resolver, override } = options
  const definitions = pikkuState(packageName, 'agent', 'modelDefinitions')
  if (!definitions) {
    const resolved = resolveModelConfig(agentName, agent)
    if (override) resolved.model = resolveModelAlias(override)
    return resolved
  }

  const alias = agent.model
  if (override !== undefined) {
    throw new ForbiddenError(
      `Agent '${agentName}' does not allow model overrides.`
    )
  }
  if (!Object.hasOwn(definitions, alias)) {
    throw new ServiceUnavailableError(
      `Agent '${agentName}' uses undeclared model '${alias}'.`
    )
  }
  if (!resolver) {
    throw new ServiceUnavailableError(
      `Model '${alias}' requires the agentModelResolver service.`
    )
  }
  const definition = definitions[alias]!
  const required = definition.capabilities ?? []
  for (const capability of ['tools', 'stream', 'json_schema'] as const) {
    if (options[capability] && !required.includes(capability)) {
      throw new ServiceUnavailableError(
        `Model '${alias}' must declare '${capability}'.`
      )
    }
  }

  const target = await resolver({ agentName, packageName, alias, definition })
  if (
    !target ||
    typeof target.model !== 'string' ||
    !/^[^/\s]+\/\S+$/.test(target.model) ||
    !Array.isArray(target.capabilities)
  ) {
    throw new ServiceUnavailableError(
      `Model '${alias}' requires a provider-qualified binding with capabilities.`
    )
  }
  for (const capability of required) {
    if (!target.capabilities.includes(capability)) {
      throw new ServiceUnavailableError(
        `Binding for '${alias}' lacks '${capability}'.`
      )
    }
  }
  return {
    model: target.model,
    temperature: agent.temperature,
    maxSteps: agent.maxSteps,
  }
}
