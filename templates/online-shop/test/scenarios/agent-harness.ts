/**
 * Driving the shop's agents, MCP tools and schemas from test code, outside any
 * wired function. Inside one, `rpc.agent` and `rpc.invoke` are the way in.
 */
import { resolveModelAlias, runAgent } from '#pikku/agent'
import { getMCPToolsMeta, MCPError, runMCPTool } from '#pikku/mcp'
import {
  runConversation,
  type TargetAgentDriver,
  type VirtualUserLLM,
} from '#pikku/scenarios'
import { virtualUserConfigs } from '#pikku/scenarios/pikku-virtual-users.gen.js'
import { getSchema } from '#pikku/utils'

// @snippet start resolveModelAlias
/** The model a suite's own virtual users run on: an alias from `models` in pikku.config.json, or a concrete `provider/model`. */
export const virtualUserModel = (): string =>
  resolveModelAlias(process.env.VIRTUAL_USER_MODEL ?? 'openai/gpt-4o-mini')
// @snippet end resolveModelAlias

// @snippet start runAgentDirect
/**
 * One question to the shop assistant, with no session behind it: the run is
 * owned by the anonymous id given here, so it cannot reach a shopper's threads.
 */
export const askShopAssistant = async (message: string, threadId: string) => {
  const { text } = await runAgent(
    'shopAssistant',
    { message, threadId, resourceId: threadId },
    { anonymousOwnerResourceId: `harness-${threadId}` }
  )
  return text
}
// @snippet end runAgentDirect

// @snippet start runConversation
/**
 * A virtual user, played by the suite's own model, holds a real conversation
 * with the shop assistant in-process and then judges whether it got what it
 * came for.
 */
export const shopperAsksForAJacket = (llm: VirtualUserLLM) => {
  const threadId = `conversation-${Date.now()}`
  const target: TargetAgentDriver = {
    run: (message) =>
      runAgent(
        'shopAssistant',
        { message, threadId, resourceId: threadId },
        { anonymousOwnerResourceId: threadId }
      ),
    approve: async () => {
      throw new Error('No shop assistant tool asks for approval')
    },
  }
  return runConversation({
    virtualUser: virtualUserConfigs.shopper,
    virtualUserId: 'shopper',
    agentName: 'shopAssistant',
    task: 'Find a waterproof jacket and add it to your basket',
    evaluate: 'The assistant added a jacket to the basket',
    approvals: 'never',
    model: virtualUserModel(),
    target,
    llm,
  })
}
// @snippet end runConversation

// @snippet start mcpToolInProcess
/**
 * Calls one of the shop's MCP tools the way an MCP server would, without one
 * running. A refused call comes back as the JSON-RPC error a client would see.
 */
export const callShopTool = async (
  name: string,
  args: Record<string, unknown>
) => {
  if (!getMCPToolsMeta()[name]) {
    throw new Error(`The shop has no MCP tool named '${name}'`)
  }
  try {
    return await runMCPTool({ jsonrpc: '2.0', id: 1, params: args }, {}, name)
  } catch (error) {
    if (error instanceof MCPError) return error.error
    throw error
  }
}
// @snippet end mcpToolInProcess

// @snippet start getSchema
/** The fields a new item may carry, read off the JSON Schema codegen registered for its input. */
export const createItemFields = (): string[] =>
  Object.keys(getSchema('CreateItemInput')?.properties ?? {})
// @snippet end getSchema
