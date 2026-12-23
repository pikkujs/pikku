export const serializeAgentTypes = (
  functionTypesImportPath: string,
  middlewareTypesImportPath: string,
  authTypesImportPath: string,
  agentMapImportPath: string,
  scopesImportPath: string,
  scorerNamesImportPath: string,
  modelAliasesImportPath = './pikku-model-aliases.gen.js',
  addonName?: string
) => {
  return `import { CoreAgent } from '@pikku/core/agent'
import {
  agent as coreAgent,
  agentStream as coreAgentStream,
  agentResume as coreAgentResume,
  agentApprove as coreAgentApprove,
} from '@pikku/core/agent'
import {
  pikkuAgentScorer as corePikkuAgentScorer,
  pikkuAgentJudge as corePikkuAgentJudge,
} from '@pikku/core/agent-scorer'
import type { Services, PikkuFunctionConfig } from '${functionTypesImportPath}'
import type { PikkuPermission } from '${authTypesImportPath}'
import type { PikkuMiddleware } from '${middlewareTypesImportPath}'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { AgentMemoryConfig, AgentInput, ModelDefinition } from '@pikku/core/agent'
import { pikkuState } from '@pikku/core/state'
import type { AgentMap } from '${agentMapImportPath}'
import type { ScopeId } from '${scopesImportPath}'
import type { ScorerName } from '${scorerNamesImportPath}'
import type { ModelAlias } from '${modelAliasesImportPath}'

export type { AgentMap, ModelAlias }
export { defineModel } from '@pikku/core/agent'
export type { AgentInput, AgentStreamEvent } from '@pikku/core/agent'
export type { AgentModelResolver, ModelCapability, ModelDefinition } from '@pikku/core/agent'

/**
 * Snapshot of this package's inspected model declarations, keyed by export name.
 * @example snippet: getModelDefinitions
 */
export const getModelDefinitions = (): Readonly<Record<string, ModelDefinition>> =>
  structuredClone(pikkuState(${JSON.stringify(addonName ?? null)}, 'agent', 'modelDefinitions') ?? {})

/**
 * Running an agent outside a wired function, and resolving a model alias to the
 * \`provider/model\` it names. Inside a function, \`rpc.agent\` is the way in.
 */
export { runAgent, resolveModelAlias } from '@pikku/core/agent'

type AgentConfig<
  InputSchema extends StandardSchemaV1 | undefined = undefined,
  OutputSchema extends StandardSchemaV1 | undefined = undefined
> = Omit<CoreAgent<PikkuPermission, PikkuMiddleware, ScopeId, ScorerName>, 'tools' | 'agents' | 'workflows' | 'memory' | 'input' | 'output' | 'model'> & {
  /** Use a defineModel export name. Run pikku all after editing declarations. */
  model: ModelAlias
  input?: InputSchema
  output?: OutputSchema
  memory?: Omit<AgentMemoryConfig, 'workingMemory'> & { workingMemory?: StandardSchemaV1 }
  tools?: object[]
  agents?: AgentConfig<StandardSchemaV1 | undefined, StandardSchemaV1 | undefined>[]
  workflows?: object[]
}

/**
 * Declares an agent: the model, the prompt, the tools it may call and the shape
 * of what it returns. Wire it like any other function.
 *
 * Its export name is what \`rpc.agent.run\` and \`usePikkuAgent\` take. \`model\` is
 * \`provider/model\` or an alias (\`pikku doc models\`). \`tools\` takes the functions
 * themselves or \`ref('name')\`. A function with \`approvalRequired: true\` pauses
 * the run until it is approved. \`memory.storage\` names an agent storage service.
 *
 * @example snippet: aiAgent
 */
export const pikkuAgent = <
  InputSchema extends StandardSchemaV1 | undefined = undefined,
  OutputSchema extends StandardSchemaV1 | undefined = undefined
>(
  agent: AgentConfig<InputSchema, OutputSchema>
) => {
  return agent
}

/**
 * Declares a scorer that grades an agent run programmatically — a function over
 * the run's input and output returning a score.
 *
 * @example snippet: agentScorer
 */
export const pikkuAgentScorer = (
  config: Parameters<typeof corePikkuAgentScorer<Services>>[0]
) => corePikkuAgentScorer<Services>(config)

/**
 * Declares a scorer that grades an agent run with another model, for the
 * qualities a programmatic check cannot express.
 *
 * @example snippet: agentJudge
 */
export const pikkuAgentJudge = (
  config: Parameters<typeof corePikkuAgentJudge<Services>>[0]
) => corePikkuAgentJudge<Services>(config)



/**
 * A ready-made function that runs the named agent once and returns its result —
 * wire it straight to a route when you need no logic around the run.
 *
 * @example snippet: aiAgentInvoke
 */
export const agent = <Name extends keyof AgentMap>(
  agentName: Name
) => {
  return coreAgent<AgentMap>(agentName as string & keyof AgentMap) as PikkuFunctionConfig<
    AgentInput,
    { runId: string; result: AgentMap[Name]['output']; usage: { inputTokens: number; outputTokens: number } },
    'session' | 'rpc'
  >
}

/**
 * The streaming counterpart of \`agent\`: wire it to a channel to send tokens and
 * tool calls as they happen instead of waiting for the run to finish.
 *
 * @example snippet: aiAgentStream
 */
export const agentStream = <Name extends keyof AgentMap>(
  agentName?: Name
) => {
  return coreAgentStream<AgentMap>(agentName as string & keyof AgentMap) as PikkuFunctionConfig<
    { agentName?: string; message: string; threadId: string; resourceId: string },
    void,
    'session' | 'rpc'
  >
}

/**
 * A ready-made function that answers one pending tool approval, letting a run
 * that paused for a human carry on.
 *
 * @example snippet: agentApproval
 */
export const agentResume = () => {
  return coreAgentResume() as PikkuFunctionConfig<
    { runId: string; toolCallId: string; approved: boolean },
    void,
    'session' | 'rpc'
  >
}

/**
 * A ready-made function that answers every pending approval for a run at once.
 * Only runs of the agent named here are accepted: a run that belongs to any
 * other agent is refused with a 403, even when the caller owns it.
 *
 * @example snippet: agentApproval
 */
export const agentApprove = <Name extends keyof AgentMap>(
  agentName: Name
) => {
  return coreAgentApprove<AgentMap>(agentName as string & keyof AgentMap) as PikkuFunctionConfig<
    { runId: string; approvals: { toolCallId: string; approved: boolean }[] },
    unknown,
    'session' | 'rpc'
  >
}
`
}
