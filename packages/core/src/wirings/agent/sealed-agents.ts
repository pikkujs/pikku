import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  AgentOutputValidationError,
  AIProviderNotConfiguredError,
} from '../../errors/errors.js'
import { pikkuState } from '../../pikku-state.js'
import type {
  AgentRunnerParams,
  AgentRunnerService,
  AgentStepResult,
} from '../../services/agent-runner-service.js'
import { InMemoryAgentRunStateService } from '../../services/in-memory-agent-run-state-service.js'
import type { CoreSingletonServices } from '../../types/core.types.js'
import type { ModelDefinition } from './agent-model-config.js'
import { runAgent } from './agent-runner.js'
import type { AgentInput, CoreAgent } from './agent.types.js'

/**
 * Where a sealed addon sends what it asks a model. Nobody can own it
 * (RFC 6761), so such a request means something only to the host that runs it.
 */
export const SEALED_AGENT_RUNNER_ORIGIN = 'https://agent-runner.invalid'

/** What the host is asked: `POST <origin>/run`. It answers with an `AgentStepResult`. */
export type SealedAgentRequest = Pick<
  AgentRunnerParams,
  'temperature' | 'instructions' | 'messages' | 'outputSchema' | 'agentId'
> & {
  /** The export name of a `defineModel`. The host decides which model that is. */
  model: string
}

export type SealedAgents = {
  agents: Record<
    string,
    {
      agent: CoreAgent<any, any>
      /** The JSON Schema of its `output`. */
      outputSchema?: object
    }
  >
  models: Record<string, ModelDefinition>
}

/** Declared models need a provider in front of their name once they are resolved. */
const HOST = 'host/'

/**
 * The `agentRunner` of a sealed addon. It has no model and no key: each call is
 * a request to its host, which picks the model, pays for it and sets the limit.
 */
class SealedAgentRunner implements AgentRunnerService {
  async run({
    model,
    temperature,
    instructions,
    messages,
    outputSchema,
    agentId,
  }: AgentRunnerParams): Promise<AgentStepResult> {
    const request: SealedAgentRequest = {
      model: model.slice(HOST.length),
      temperature,
      instructions,
      messages,
      outputSchema,
      agentId,
    }
    const response = await fetch(new URL('run', SEALED_AGENT_RUNNER_ORIGIN), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (response.status === 503) throw new AIProviderNotConfiguredError()
    if (!response.ok) throw new Error('The host refused to ask the model')
    return response.json() as Promise<AgentStepResult>
  }

  async stream(): Promise<AgentStepResult> {
    throw new Error('A sealed addon gets the whole answer at once. Use run.')
  }
}

/**
 * Registers the agents of a sealed addon, and gives it `rpc.agent.run` for
 * them. Its host has already checked who is asking, so an agent's own `auth`,
 * `scopes` and `permissions` do not apply, as a function's do not.
 */
export const sealAgents = ({ agents, models }: SealedAgents) => {
  const names = Object.keys(agents)
  pikkuState(null, 'agent', 'modelDefinitions', models)
  pikkuState(
    null,
    'agent',
    'agentsMeta',
    Object.fromEntries(
      Object.entries(agents).map(([name, { agent, outputSchema }]) => [
        name,
        {
          name: agent.name,
          description: agent.description,
          role: agent.role,
          personality: agent.personality,
          goal: agent.goal,
          model: agent.model,
          inputSchema: null,
          outputSchema: outputSchema ? name : null,
          workingMemorySchema: null,
        },
      ])
    )
  )
  for (const name of names) {
    const { agent, outputSchema } = agents[name]!
    pikkuState(null, 'agent', 'agents').set(name, {
      ...agent,
      auth: false,
      scopes: undefined,
      permissions: undefined,
    })
    if (outputSchema) {
      pikkuState(null, 'misc', 'schemas').set(name, outputSchema)
    }
  }

  return ({ logger }: Pick<CoreSingletonServices, 'logger'>) => ({
    run: async (name: string, input: AgentInput) => {
      // Shared by calls side by side, so nothing in it may be of one call.
      const services: Partial<CoreSingletonServices> = {
        logger,
        agentRunner: new SealedAgentRunner(),
        agentRunState: new InMemoryAgentRunStateService(),
        agentModelResolver: async ({ alias, definition }) => ({
          model: HOST + alias,
          capabilities: definition.capabilities ?? [],
        }),
      }
      pikkuState(
        null,
        'package',
        'singletonServices',
        services as CoreSingletonServices
      )
      const { runId, text, object, usage } = await runAgent(name, input, {})
      const schema = agents[name]!.agent.output as StandardSchemaV1 | undefined
      if (!schema) return { runId, result: text, usage }
      const checked = await schema['~standard'].validate(object)
      if (checked.issues) {
        throw new AgentOutputValidationError(
          name,
          checked.issues.map(({ message }) => message)
        )
      }
      return { runId, result: checked.value, usage }
    },
  })
}
