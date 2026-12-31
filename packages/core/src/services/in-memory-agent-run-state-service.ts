import {
  isApprovalExpired,
  type AgentRunStateService,
  type ApprovalClaim,
  type CreateRunInput,
  type SaveScoreInput,
} from './agent-run-state-service.js'
import type {
  AgentRunState,
  PendingApproval,
} from '../wirings/agent/agent.types.js'
import type { AgentRunScore } from '../wirings/agent-scorer/agent-scorer.types.js'

/**
 * An {@link AgentRunStateService} held in process memory, for development and
 * tests. Runs are lost on restart and not shared between processes, so a run
 * paused for approval cannot be resumed elsewhere. Reads return snapshots.
 * Stored inputs (including tool arguments and score metadata) must support
 * `structuredClone`. A run's identity and creation time remain fixed.
 */
export class InMemoryAgentRunStateService implements AgentRunStateService {
  private runs = new Map<string, AgentRunState>()
  private scores = new Map<string, AgentRunScore[]>()
  private counter = 0

  async createRun(run: CreateRunInput): Promise<string> {
    const runId = `run-${++this.counter}-${Date.now()}`
    this.runs.set(runId, structuredClone({ ...run, runId }))
    return runId
  }

  async updateRun(
    runId: string,
    updates: Partial<AgentRunState>
  ): Promise<void> {
    const run = this.runs.get(runId)
    if (!run) return
    const changes: Partial<AgentRunState> = {}
    if (updates.status !== undefined) changes.status = updates.status
    if (updates.errorMessage !== undefined)
      changes.errorMessage = updates.errorMessage
    if (updates.suspendReason !== undefined)
      changes.suspendReason = updates.suspendReason
    if (updates.missingRpcs !== undefined)
      changes.missingRpcs = updates.missingRpcs
    if (updates.pendingApprovals !== undefined)
      changes.pendingApprovals = updates.pendingApprovals
    if (updates.usage !== undefined) changes.usage = updates.usage
    Object.assign(run, structuredClone(changes), { updatedAt: new Date() })
  }

  async getRun(runId: string): Promise<AgentRunState | null> {
    const run = this.runs.get(runId)
    return run ? structuredClone(run) : null
  }

  async getRunsByThread(threadId: string): Promise<AgentRunState[]> {
    return structuredClone(
      [...this.runs.values()].filter((r) => r.threadId === threadId)
    )
  }

  async resolveApproval(claim: ApprovalClaim): Promise<boolean> {
    const { runId, toolCallId } = claim
    const run = this.runs.get(runId)
    if (run?.status !== 'suspended' || !run.pendingApprovals) return false
    const approval = run.pendingApprovals.find(
      (a) => a.toolCallId === toolCallId
    )
    if (!approval || isApprovalExpired(approval)) {
      return false
    }
    run.pendingApprovals = run.pendingApprovals.filter(
      (a) => a.toolCallId !== toolCallId
    )
    run.updatedAt = new Date()
    return true
  }

  async findRunByToolCallId(
    toolCallId: string
  ): Promise<{ run: AgentRunState; approval: PendingApproval } | null> {
    for (const run of this.runs.values()) {
      if (run.status === 'suspended' && run.pendingApprovals) {
        const approval = run.pendingApprovals.find(
          (a) => a.toolCallId === toolCallId
        )
        if (approval) {
          return structuredClone({ run, approval })
        }
      }
    }
    return null
  }

  async saveScore(score: SaveScoreInput): Promise<void> {
    const existing = this.scores.get(score.runId) ?? []
    existing.push(structuredClone({ ...score, createdAt: new Date() }))
    this.scores.set(score.runId, existing)
  }

  async getScores(runId: string): Promise<AgentRunScore[]> {
    return structuredClone(this.scores.get(runId) ?? [])
  }
}
