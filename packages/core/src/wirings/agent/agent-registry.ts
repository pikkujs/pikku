import type { CoreAgent, AgentRunState } from './agent.types.js'
import { pikkuState } from '../../pikku-state.js'
import {
  assertValidApprovalTtl,
  refuseExpiredApprovals,
} from './agent-approval-expiry.js'
import type { AgentRunStateService } from '../../services/agent-run-state-service.js'
import {
  agentSessionScope,
  assertAgentAuthorized,
  assertResourcePrincipalOwner,
  resolveAgent,
  type RunAgentParams,
} from './agent-prepare.js'

/**
 * Registers an agent's runtime config under its name. Called by generated code.
 *
 * Skipped with a warning when the inspector recorded no metadata for the agent.
 *
 * @throws Error when an agent with the same name is already registered.
 * @internal
 */
export const addAgent = (
  agentName: string,
  agent: CoreAgent<any, any>,
  packageName: string | null = null
) => {
  const agentsMeta = pikkuState(packageName, 'agent', 'agentsMeta')
  const agentMeta = agentsMeta[agentName]
  if (!agentMeta) {
    console.warn(
      `[pikku] Skipping AI agent '${agentName}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }
  assertValidApprovalTtl(agentName, agent.approvalTtlMs)
  const agents = pikkuState(packageName, 'agent', 'agents')
  if (agents.has(agentName)) {
    throw new Error(`AI agent already exists: ${agentName}`)
  }
  agents.set(agentName, agent)
}

export async function approveAgent(
  agentRunState: AgentRunStateService,
  runId: string,
  approvals: { toolCallId: string; approved: boolean }[],
  params: RunAgentParams = {}
): Promise<{
  status: 'resumed' | 'suspended'
  runId: string
  approved: string[]
  rejected: string[]
  remainingApprovals: number
}> {
  if (!agentRunState) throw new Error('AgentRunStateService not available')

  const run = await agentRunState.getRun(runId)
  if (!run) throw new Error('Run not found: ' + runId)
  assertResourcePrincipalOwner(
    params,
    agentSessionScope(run.agentName),
    run.resourceId,
    'run'
  )
  if (run.status !== 'suspended')
    throw new Error('Run is not suspended: ' + run.status)

  const { agent, packageName } = resolveAgent(run.agentName)
  await assertAgentAuthorized(agent, params, packageName)

  const answeredIds = new Set(approvals.map((a) => a.toolCallId))
  await refuseExpiredApprovals(
    agentRunState,
    runId,
    (run.pendingApprovals ?? []).filter((p) => answeredIds.has(p.toolCallId))
  )

  const approvedIds = new Set(
    approvals.filter((a) => a.approved).map((a) => a.toolCallId)
  )
  const rejectedIds = new Set(
    approvals.filter((a) => !a.approved).map((a) => a.toolCallId)
  )

  const remaining = (run.pendingApprovals ?? []).filter(
    (p: NonNullable<AgentRunState['pendingApprovals']>[number]) =>
      !approvedIds.has(p.toolCallId) && !rejectedIds.has(p.toolCallId)
  )

  const hasApproved = approvedIds.size > 0
  await agentRunState.updateRun(runId, {
    status: hasApproved ? 'running' : 'suspended',
    // An update skips undefined fields, so an answered list is cleared with [].
    pendingApprovals: remaining,
  })

  return {
    status: hasApproved ? 'resumed' : 'suspended',
    runId,
    approved: [...approvedIds],
    rejected: [...rejectedIds],
    remainingApprovals: remaining.length,
  }
}

export const getAgents = () => {
  return pikkuState(null, 'agent', 'agents')
}

export const getAgentsMeta = () => {
  return pikkuState(null, 'agent', 'agentsMeta')
}
