/**
 * What the token an MCP client holds for one endpoint is worth anywhere else.
 */
import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'

export interface TokenReach {
  /** The id of the user the token signs in as on Better Auth's session route. */
  sessionUserId?: string
  /** The status an RPC call to an unexposed addon function answers. */
  unexposedRpcStatus: number
}

export const triesMcpTokenElsewhere = pikkuScenarioStep<
  { token: string; rpcName: string },
  TokenReach
>({
  name: 'triesMcpTokenElsewhere',
  description: 'presents the MCP token to routes other than the MCP endpoint',
  template: 'presents the token to other routes',
  default: async (_services, { token, rpcName }, { scenarioStep }) => {
    const { apiUrl } = requireScenarioEnv(scenarioStep)
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      origin: apiUrl,
    }
    const session = await fetch(`${apiUrl}/api/auth/get-session`, { headers })
    const body = (await session.json()) as { user?: { id?: string } } | null
    const rpc = await fetch(`${apiUrl}/rpc/${rpcName}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ data: { name: 'written over RPC' } }),
    })
    return { sessionUserId: body?.user?.id, unexposedRpcStatus: rpc.status }
  },
})

export const expectsTokenReach = pikkuScenarioStep<
  { reach: TokenReach; userId: string },
  { ok: true }
>({
  name: 'expectsTokenReach',
  description:
    'expects a full session elsewhere, and no way to the unexposed function',
  template: 'expects the token to be a whole session',
  default: async (_services, { reach, userId }) => {
    if (reach.sessionUserId !== userId) {
      throw new Error(
        `Expected the token to be ${userId}'s session, got ${JSON.stringify(reach)}`
      )
    }
    if (reach.unexposedRpcStatus < 400) {
      throw new Error(
        `Expected the unexposed function to be refused over RPC, got ${reach.unexposedRpcStatus}`
      )
    }
    return { ok: true }
  },
})
