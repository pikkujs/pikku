import type {
  IssueDefinition,
  IssueReport,
  IssueReportReceipt,
} from './domain.js'
import type { CoreUserSession } from '../types/core.types.js'
export type IncidentScope = {
  organizationId: string
  projectId: string
  stageId: string
  tenantId?: string
}
export type IncidentSeverity = 'warning' | 'high' | 'critical'
export type IncidentDuration = `${number}${'s' | 'm' | 'h'}`
export type IncidentCondition = (
  | { errors: number }
  | { errorRate: number; minRequests: number }
  | { p95: IncidentDuration; minRequests: number; baselineMultiple?: number }
) & { within: IncidentDuration; consecutive?: number }
export type IncidentRule = { id: string; when: IncidentCondition } & (
  { action: 'investigate' } | { action: 'incident'; severity: IncidentSeverity }
)
export type RecoveryCondition = {
  within: IncidentDuration
  minRequests: number
  errorRateBelow: number
  consecutive: number
  p95Below?: IncidentDuration
}
/** When repeated failures call for an investigation or an incident, and what proves recovery. Attach it with `incidentPolicy`. */
export interface IncidentPolicy {
  readonly name: string
  readonly description: string
  readonly rules: readonly IncidentRule[]
  readonly recovery?: RecoveryCondition
}
export type IncidentPolicies = Readonly<Record<string, IncidentPolicy>>
export interface IncidentThreshold {
  policy: string
  rule: string
  metric: 'errors' | 'errorRate' | 'p95Ms'
  threshold: number
}
export interface IncidentThresholdRevision extends IncidentThreshold {
  version: string
  effectiveAt: number
}
export interface OutcomeSample {
  at: number
  outcome: 'success' | 'fault'
  durationMs?: number
}
export interface TerminalOutcome extends OutcomeSample {
  operationId: string
  eventId: string
  cause?: string
  evidenceId?: string
}
export interface IncidentDecision {
  action: 'monitor' | 'investigate' | 'incident'
  severity?: IncidentSeverity
  matches: {
    policy: string
    rule: string
    thresholdVersion?: string
    faults: number
    requests: number
    windowMs: number
    p95Ms?: number
    baselineMs?: number
  }[]
}
export interface Issue {
  id: string
  version: number
  type: string
  subject: string
  cause: string
  firstSeen: number
  lastSeen: number
  occurrences: number
  state: 'open' | 'resolved' | 'ignored'
  ignoredUntil?: number
  evidenceId?: string
}
export interface Incident {
  id: string
  version: number
  subject: string
  episode: number
  issueIds: string[]
  severity: IncidentSeverity
  state: 'open' | 'acknowledged' | 'resolved'
  declaredAt: number
  acknowledgedAt?: number
  resolvedAt?: number
  verifiedWindow?: { since: number; until: number }
  recovery: 'unknown' | 'unhealthy' | 'verifying' | 'verified'
  policyVersion: string
  decision: IncidentDecision
}
export interface IncidentCommand {
  commandId: string
  expectedVersion: number
  principalId: string
  reason: string
}
export type IncidentEventType =
  | 'issue.opened'
  | 'issue.reopened'
  | 'issue.resolved'
  | 'issue.ignored'
  | 'investigation.requested'
  | 'incident.declared'
  | 'incident.escalated'
  | 'incident.acknowledged'
  | 'incident.resolved'
  | 'fix.requested'
export interface IncidentEvent {
  schemaVersion: 1
  scopeRef: string
  aggregateId: string
  episode: number | null
  policyVersion: string
  causationId: string
  id: string
  event: IncidentEventType
  type: string
  subject: string
  at: number
  principalId: string
  reason: string
  issueId?: string
  incidentId?: string
  severity?: IncidentSeverity
  version: number
}
export interface IncidentPage<T> {
  items: T[]
  nextCursor?: string
}
export type IncidentQuery = { limit?: number; cursor?: string }
export interface IssueService {
  list(query?: IncidentQuery): Promise<IncidentPage<Issue>>
  get(id: string): Promise<Issue | undefined>
  report(fact: TerminalOutcome): Promise<IncidentDecision>
  report<T extends object>(
    definition: IssueDefinition<T>,
    report: IssueReport<NoInfer<T>>
  ): Promise<IssueReportReceipt>
  ignore(id: string, command: IncidentCommand, until: number): Promise<Issue>
  resolve(id: string, command: IncidentCommand): Promise<Issue>
  requestInvestigation(id: string, command: IncidentCommand): Promise<Issue>
}
export interface IncidentService {
  list(query?: IncidentQuery): Promise<IncidentPage<Incident>>
  get(id: string): Promise<Incident | undefined>
  declare(
    issueId: string,
    command: IncidentCommand,
    severity: IncidentSeverity
  ): Promise<Incident>
  acknowledge(id: string, command: IncidentCommand): Promise<Incident>
  escalate(
    id: string,
    command: IncidentCommand,
    severity: IncidentSeverity
  ): Promise<Incident>
  resolve(id: string, command: IncidentCommand): Promise<Incident>
  requestFix(id: string, command: IncidentCommand): Promise<Incident>
}

export interface IncidentTarget {
  projectId: string
  stageId: string
  subject: string
}

export type IncidentTool =
  | 'requestInvestigation'
  | 'declareIncident'
  | 'acknowledgeIncident'
  | 'escalateIncident'
  | 'resolveIncident'
  | 'requestFix'

export interface ConfirmedIncidentInput extends IncidentTarget {
  id: string
  confirmationId: string
}

export type IncidentToolConfirmation = IncidentScope &
  ConfirmedIncidentInput & {
    type: string
    principalId: string
    confirmedBy: string
    confirmedAt: number
    expiresAt: number
    expectedVersion: number
    reason: string
  } & (
    | {
        tool: 'declareIncident' | 'escalateIncident'
        severity: IncidentSeverity
      }
    | { tool: Exclude<IncidentTool, 'declareIncident' | 'escalateIncident'> }
  )

/** Look up the immutable human decision for this caller. Return undefined for a revoked confirmation. */
export type IncidentConfirmationLookup = (
  scope: IncidentScope & { subject: string; type: string },
  tool: IncidentTool,
  confirmationId: string,
  session: CoreUserSession
) => Promise<IncidentToolConfirmation | undefined>

export type IncidentAccess =
  | `incidentTools:${IncidentTool}`
  | 'issues:read'
  | 'issues:manage'
  | 'incidents:read'
  | 'incidents:respond'
  | 'incidents:declare'
  | 'incidents:requestFix'
  | 'investigations:request'
export type IncidentSubscription = { event: IncidentEventType; type: string }

export type IncidentWorkflowVersion = { name: string; graphHash: string }
export type IncidentWorkflowGrant = (
  scope: IncidentScope & { subject: string; type: string },
  name: string,
  filter: IncidentSubscription
) => Promise<{ since: number; workflow: IncidentWorkflowVersion } | undefined>
export type IncidentWorkflowStart = (
  input: { assignmentId: string },
  options: {
    runId: string
    expectedWorkflow: IncidentWorkflowVersion
    wire: { type: 'trigger'; id: string }
  }
) => Promise<{ runId: string }>
export type IncidentAssignment = Omit<IncidentEvent, 'principalId' | 'reason'>

export interface IncidentHost {
  executeConfirmed(
    tool: IncidentTool,
    input: ConfirmedIncidentInput,
    session: CoreUserSession
  ): Promise<{ id: string; version: number }>
  authorize(
    target: IncidentTarget,
    access: IncidentAccess,
    session: CoreUserSession
  ): Promise<boolean>
  bind(
    target: IncidentTarget,
    session: CoreUserSession
  ): Promise<{ issues: IssueService; incidents: IncidentService }>
  due(): Promise<string[]>
  pollWorkflows(): Promise<void>
  claim(assignmentId: string): Promise<string>
  dispatch(assignmentId: string, lease: string): Promise<void>
  handoff(
    name: string,
    assignmentId: string,
    start: IncidentWorkflowStart
  ): Promise<void>
  assignment(name: string, assignmentId: string): Promise<IncidentAssignment>
  subscribe(
    filter: IncidentSubscription,
    emit: (assignment: { assignmentId: string }) => void,
    name: string
  ): Promise<() => void | Promise<void>>
}
