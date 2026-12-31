import type { Generated } from 'kysely'
import type {
  WorkflowStatus,
  StepStatus,
  WorkflowVersionStatus,
} from '@pikku/core/workflow'

export interface ChannelsTable {
  channelId: string
  channelName: string
  createdAt: Generated<Date>
  openingData: string
  /** The connection's W3C trace. */
  traceparent: string | null
  pikkuUserId: string | null
  /** JSON-serialized per-socket channel state, keyed by channelId. */
  state: string | null
  resumeKeyHash: string | null
  resumeUntil: number | null
  subscriptions: string | null
  lastWire: Generated<Date>
}

export interface ChannelSubscriptionsTable {
  channelId: string
  topic: string
}

export interface WorkflowRunsTable {
  workflowRunId: Generated<string>
  workflow: string
  status: WorkflowStatus
  input: string
  output: string | null
  error: string | null
  state: Generated<string>
  inline: Generated<boolean>
  graphHash: string | null
  deterministic: Generated<boolean>
  plannedSteps: string | null
  wire: string | null
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface WorkflowStepTable {
  workflowStepId: Generated<string>
  workflowRunId: string
  stepName: string
  rpcName: string | null
  data: string | null
  status: Generated<StepStatus>
  result: string | null
  error: string | null
  childRunId: string | null
  branchTaken: string | null
  retries: number | null
  retryDelay: string | null
  fromStepName: string | null
  /** The history attempt currently in flight; see WorkflowStepHistoryTable.attempt. */
  currentAttempt: number | null
  /**
   * When the dispatch holding a `running` step stops owning it. Null is a step
   * nothing is expected to hand back — one parked on a child run, or written
   * before it was ever claimed. Epoch milliseconds, on the clock leases are
   * judged by; see `appNowMs`.
   */
  leaseExpiresAt: number | null
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface WorkflowStepHistoryTable {
  historyId: Generated<string>
  workflowStepId: string
  status: StepStatus
  result: string | null
  error: string | null
  /**
   * Monotonic attempt number within the step, starting at 1. Orders attempts
   * and identifies the live one without relying on `createdAt`, which cannot
   * separate a retry from the attempt it replaces in the same millisecond.
   */
  attempt: number | null
  createdAt: Generated<Date>
  runningAt: Date | null
  scheduledAt: Date | null
  succeededAt: Date | null
  failedAt: Date | null
}

export interface WorkflowVersionsTable {
  workflowName: string
  graphHash: string
  graph: string
  source: string
  status: Generated<WorkflowVersionStatus>
  createdAt: Generated<Date>
}

export interface WorkflowStorageTable {
  workflow: string
  /** UTC `YYYY-MM-DD`, or `0000-00-00` for the baseline a recount writes. */
  day: string
  bytes: Generated<number>
  runs: Generated<number>
  bytesWritten: Generated<number>
}

export interface AgentThreadsTable {
  id: string
  resourceId: string
  title: string | null
  metadata: string | null
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface AgentMessageTable {
  id: string
  threadId: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  createdAt: Generated<Date>
}

export interface AgentToolCallTable {
  id: string
  threadId: string
  messageId: string
  runId: string | null
  toolName: string
  args: string
  result: string | null
  approvalStatus: 'approved' | 'denied' | 'pending' | null
  approvalType: 'agent-call' | 'tool-call' | null
  agentRunId: string | null
  displayToolName: string | null
  displayArgs: string | null
  /** Epoch milliseconds after which a pending approval can no longer be claimed. */
  approvalExpiresAt: number | null
  createdAt: Generated<Date>
}

export interface AgentWorkingMemoryTable {
  id: string
  scope: string
  data: string
  updatedAt: Generated<Date>
}

export interface AgentRunTable {
  runId: Generated<string>
  agentName: string
  threadId: string
  resourceId: string
  /**
   * `interrupted` is distinct from `failed`: the run was stopped on purpose,
   * usually because the user talked over it. Nothing went wrong, so it should
   * not show up in error reporting.
   */
  status: Generated<
    'running' | 'suspended' | 'completed' | 'failed' | 'interrupted'
  >
  errorMessage: string | null
  suspendReason: 'approval' | 'credential' | 'rpc-missing' | null
  missingRpcs: string | null
  /** JSON-serialized approvals the run is suspended on. */
  pendingApprovals: string | null
  usageInputTokens: Generated<number>
  usageOutputTokens: Generated<number>
  usageModel: Generated<string>
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface AgentRunScoreTable {
  id: string
  runId: string
  scorerName: string
  /** 0..1, so grades are comparable across scorers. */
  score: number
  reason: string | null
  /** JSON-serialized structured detail the scorer returned alongside the score. */
  metadata: string | null
  createdAt: Generated<Date>
}

export interface PikkuDeploymentsTable {
  deploymentId: string
  endpoint: string
  lastHeartbeat: Generated<Date>
  createdAt: Generated<Date>
}

export interface PikkuDeploymentFunctionsTable {
  deploymentId: string
  functionName: string
}

export interface SecretsTable {
  key: string
  ciphertext: string
  wrappedDek: string
  keyVersion: number
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface KekSaltsTable {
  keyVersion: number
  salt: string
  createdAt: Generated<Date>
}

export interface SecretsAuditTable {
  id: string
  secretKey: string
  action: string
  performedAt: Generated<Date>
}

export interface CredentialsTable {
  name: string
  userId: string | null
  ciphertext: string
  wrappedDek: string
  keyVersion: number
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

export interface CredentialsAuditTable {
  id: string
  credentialName: string
  userId: string | null
  action: string
  performedAt: Generated<Date>
}

export interface UserSessionsTable {
  pikkuUserId: string
  session: string
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
}

/**
 * The declared scope set, synced from generated SCOPES.
 *
 * Additive: a scope removed from code leaves an inert row rather than
 * cascading a grant away mid-deploy. `pikku scopes prune` removes them
 * deliberately.
 */
export interface PikkuScopesTable {
  name: string
  description: string | null
  /**
   * False once a scope is no longer declared in code. Marking is
   * non-destructive — grants survive until `pikku scopes prune` removes them
   * deliberately.
   */
  declared: Generated<boolean>
}

/** A role: a bag of scopes, composed by an admin or declared in code. */
export interface PikkuRolesTable {
  name: string
  description: string | null
  /** Declared with `defineSystemRole`, and therefore not editable here. */
  system: Generated<boolean>
  /** False for a system role whose declaration has gone: held, but inert. */
  declared: Generated<boolean>
  createdAt: Generated<Date>
}

/** A feature flag's operator state. What code declared lives beside it. */
export interface PikkuFeatureFlagsTable {
  name: string
  description: string | null
  /** The declared `anyOf` scope list as JSON, or null for a pure switch. */
  anyOf: string | null
  enabled: Generated<boolean>
  rolloutPercent: number | null
  /** False for a flag whose declaration has gone: switchable, but not offered. */
  declared: Generated<boolean>
  updatedBy: string | null
  note: string | null
  updatedAt: Generated<Date>
}

/** What a declared trigger source registered with its provider. */
export interface PikkuTriggerSourceTable {
  name: string
  kind: string
  baseUrl: string | null
  labelPrefix: string | null
  declared: Generated<boolean>
  enabled: Generated<boolean>
  status: string | null
  /** The last setup's provider identifiers as JSON; never a secret. */
  state: string | null
  detail: string | null
  updatedAt: Generated<Date>
}

/** What the trigger runner last recorded for one listener source. */
export interface PikkuListenerStatusTable {
  name: string
  state: string
  startedAt: Date | null
  lastFiredAt: Date | null
  errorAt: Date | null
  errorMessage: string | null
}

/** What the messaging runner last recorded for one messaging registration. */
export interface PikkuMessagingStatusTable {
  name: string
  verifiedAt: Date | null
  lastMessageAt: Date | null
  rejectedAt: Date | null
  rejectedReason: string | null
}

/** A named lease, current or last. */
export interface PikkuLeaseTable {
  key: string
  holder: string
  token: number
  /** Epoch milliseconds on the clock leases are judged by; see `appNowMs`. */
  expiresAt: number
}

/** A fixed window of hits on one key, current or last. */
export interface PikkuRateLimitTable {
  key: string
  count: number
  /** Epoch milliseconds on the clock windows are judged by; see `appNowMs`. */
  resetAt: number
}

/** A project that asked for a widget's attention, and its latest check. */
export interface PikkuAttentionTable {
  widget: string
  projectKey: string
  status: string | null
  /** JSON text. */
  score: string | null
  error: string | null
  /** Epoch milliseconds on this process's clock. */
  updatedAt: number | null
}

/** One directed edge. Endpoint IDs are JSON-encoded strings. */
export interface PikkuGraphEdgesTable {
  graph: string
  scope: string
  relation: string
  fromType: string
  toType: string
  sourceId: string
  targetId: string
}

/** One change to a temporal edge. Rows are only ever inserted. */
export interface PikkuGraphHistoryTable {
  graph: string
  scope: string
  relation: string
  fromType: string
  toType: string
  /** Endpoint IDs are JSON-encoded strings. */
  sourceId: string
  targetId: string
  /** Counts the changes to one edge. */
  revision: number
  /** Epoch milliseconds from which the change is in effect. */
  validAt: number
  /** Epoch milliseconds it was recorded, rising with `revision`. */
  recordedAt: number
  /** 1 when connected, 0 when not. */
  connected: number
  /** 1 when `validAt` had already come by the clock at the write, else 0. */
  due: number
}

/** One reading. Exactly one of the value columns is set. */
export interface PikkuTimeSeriesTable {
  name: string
  scope: string
  series: string
  at: number
  id: string
  numberValue: number | null
  textValue: string | null
}

/** One cached JSON value and when it expires. */
export interface PikkuCacheTable {
  key: string
  /** JSON text. */
  value: string
  /** Epoch milliseconds on this process's clock. */
  expiresAt: number
}

/** One revision of a Loro document. `payload` and `metadata` start with a colon. */
export interface PikkuLoroUpdatesTable {
  collection: string
  documentId: string
  version: number
  author: string
  payload: string
  metadata: string | null
  snapshotKey: string | null
  createdAt: Generated<Date>
}

/** One key version in the ledger `KyselyKeyStore` keeps. Timestamps are ISO 8601 text. */
export interface PikkuKeyTable {
  kid: string
  name: string
  scopeKey: string
  version: number
  algorithm: string
  purpose: string
  publicKey: string | null
  status: string
  createdAt: string
  activatedAt: string | null
  publishedAt: string | null
  verifyUntil: string | null
  retiredAt: string | null
  custody: string
  privateRef: string | null
  privateWrapped: string | null
  /** JSON: `jsonb` on Postgres, text elsewhere. Written as a string, read through `parseJson`. */
  metadata: string | null
  /** Compare-and-set token for `updateCustody`. */
  rev: number
  /** 1 while `active`, null otherwise; one per (name, scopeKey). */
  activeSlot: number | null
  /** 1 while `pending`, null otherwise; one per (name, scopeKey). */
  pendingSlot: number | null
}

/** One subject's short-circuit, in either direction, over a flag's rollout. */
export interface PikkuFeatureFlagOverridesTable {
  flag: string
  subjectId: string
  subjectKind: string
  enabled: boolean
  grantedBy: string | null
  grantedAt: Generated<Date>
}

export interface PikkuRoleScopesTable {
  role: string
  scope: string
}

export interface PikkuUserRoleTable {
  userId: string
  role: string
  grantedBy: string | null
  grantedAt: Generated<Date>
}

/** A scope granted directly to a user, outside of any role. */
export interface PikkuUserScopeTable {
  userId: string
  scope: string
  grantedBy: string | null
  grantedAt: Generated<Date>
}

export interface WebhookDeliveryTable {
  deliveryId: string
  organizationId: string | null
  url: string
  event: string | null
  status: Generated<'pending' | 'delivered' | 'failed'>
  attempts: Generated<number>
  createdAt: Generated<Date>
  updatedAt: Generated<Date>
  deliveredAt: Date | null
}

export interface WebhookDeliveryAttemptTable {
  attemptId: string
  deliveryId: string
  attemptNumber: number
  statusCode: number | null
  responseBody: string | null
  error: string | null
  createdAt: Generated<Date>
}

export interface WebhookReceiptTable {
  receiptId: string
  source: string
  event: string
  providerEventId: string | null
  status: Generated<'pending' | 'delivered' | 'failed'>
  attempts: Generated<number>
  lastError: string | null
  createdAt: Generated<Date>
  deliveredAt: Date | null
}

/**
 * One virtual-user run. The JSON columns (`goals`, `memory`, `findings`,
 * `tally`) are text the store serialises itself, so the row is byte-identical
 * on every engine.
 */
export interface VirtualUserRunTable {
  runId: string
  virtualUserId: string
  disposition: string
  /**
   * Read back as a string by some drivers — a BIGINT does not always fit a JS
   * number — so the store narrows it rather than trusting the column type.
   */
  seed: string | number | bigint
  status: Generated<'running' | 'completed' | 'failed'>
  goals: Generated<string>
  memory: Generated<string>
  findings: Generated<string>
  intents: Generated<string>
  tally: string | null
  stoppedBy: string | null
  error: string | null
  startedBy: string | null
  /**
   * Written as an ISO string and read back as whatever the driver returns — a
   * bare SQLite driver cannot bind a `Date` at all, and the store normalises
   * both ends.
   */
  createdAt: Generated<Date | string>
  finishedAt: Date | string | null
}

/**
 * One audit event. Every column is text on every engine so a locally-run
 * project and a deployed stage write rows the same reader can read; the JSON
 * columns (`tables`, `changedCols`, `event`, `old`, `data`) are serialised by
 * {@link KyselyAuditService} rather than by a plugin.
 */
export interface AuditTable {
  auditId: string
  /** ISO 8601, because string ordering is chronological ordering. */
  occurredAt: string
  type: string
  source: Generated<string>
  outcome: string | null
  functionId: string | null
  wireType: string | null
  traceId: string | null
  transactionId: string | null
  queryId: string | null
  userId: string | null
  orgId: string | null
  pikkuUserId: string | null
  tables: string | null
  changedCols: string | null
  event: string | null
  old: string | null
  data: string | null
}

/** One analytics event, as {@link KyselyAnalyticsService} appended it. */
export interface PikkuAnalyticsEventsTable {
  eventId: string
  name: string
  /** ISO 8601, because string ordering is chronological ordering. */
  occurredAt: string
  source: string
  functionId: string | null
  wireType: string | null
  traceId: string | null
  userId: string | null
  orgId: string | null
  pikkuUserId: string | null
  /** The device id for a visitor with no session yet. */
  anonymousId: string | null
  vendorIds: string | null
  consent: string | null
  props: string | null
}

/**
 * One turn of a run's transcript.
 *
 * Its own table rather than a column on {@link VirtualUserRunTable}: a run at a
 * 500-step budget carries more transcript than every other column together, and
 * the run list would pay for it on every row.
 */
export interface VirtualUserRunStepTable {
  runId: string
  /** The engine's step number. `stepIndex` because `index` is reserved in SQL. */
  stepIndex: number
  intentId: string | null
  /** JSON: the action the engine scheduled, or the `invalid` shape. */
  action: string
  status: number | null
  /** 0 or 1: not every driver in this package can bind a boolean. */
  ok: number | null
  /** JSON-encoded, so a brace-leading response is not read back as an object. */
  response: string | null
  /** JSON array, null when the turn produced no finding. */
  findingKinds: string | null
  tokensIn: Generated<number>
  tokensOut: Generated<number>
}

/**
 * One virtual user's cadence. Nullable timestamps and 0/1 flags for the same driver
 * reasons as {@link VirtualUserRunTable}.
 */
export interface VirtualUserScheduleTable {
  virtualUserId: string
  /** 0 or 1: not every driver in this package can bind a boolean. */
  enabled: Generated<number>
  disposition: string
  goals: Generated<string>
  /** JSON, or null for the engine's own default budget. */
  budget: string | null
  /** BIGINT, so a driver may hand either back. */
  minIntervalMs: string | number | bigint
  maxIntervalMs: string | number | bigint
  nextRunAt: Date | string
  lastRunId: string | null
  lastRunAt: Date | string | null
}

export interface PikkuMessagingTable {
  partitionKey: string
  recordId: string
  revision: number
  value: string
  createdAt: number
  dueAt: number | null
}

export interface PikkuIncidentGroupTable {
  groupId: string
  revision: number
}

export interface PikkuIncidentEntryTable {
  groupId: string
  kind: string
  position: number
  value: string
}

export interface AIGatewayModelAssignmentsTable {
  namespace: string
  alias: string
  target: string
  revision: number
  updatedBy: string | null
}

export interface AIGatewayUsageTable {
  id: string
  payload: string
  receivedAt: Generated<Date>
}

export interface KyselyPikkuDB {
  aiGatewayModelAssignments: AIGatewayModelAssignmentsTable
  aiGatewayUsage: AIGatewayUsageTable
  pikkuScopes: PikkuScopesTable
  pikkuRoles: PikkuRolesTable
  pikkuRoleScopes: PikkuRoleScopesTable
  pikkuUserRole: PikkuUserRoleTable
  pikkuUserScope: PikkuUserScopeTable
  pikkuFeatureFlags: PikkuFeatureFlagsTable
  pikkuFeatureFlagOverrides: PikkuFeatureFlagOverridesTable
  pikkuTriggerSource: PikkuTriggerSourceTable
  pikkuListenerStatus: PikkuListenerStatusTable
  pikkuMessagingStatus: PikkuMessagingStatusTable
  pikkuLease: PikkuLeaseTable
  pikkuRateLimit: PikkuRateLimitTable
  pikkuGraphEdges: PikkuGraphEdgesTable
  pikkuGraphHistory: PikkuGraphHistoryTable
  pikkuTimeSeries: PikkuTimeSeriesTable
  pikkuCache: PikkuCacheTable
  pikkuLoroUpdates: PikkuLoroUpdatesTable
  pikkuMessaging: PikkuMessagingTable
  pikkuIncidentGroup: PikkuIncidentGroupTable
  pikkuIncidentEntry: PikkuIncidentEntryTable
  pikkuAttention: PikkuAttentionTable
  pikkuKey: PikkuKeyTable
  channels: ChannelsTable
  channelSubscriptions: ChannelSubscriptionsTable
  workflowRuns: WorkflowRunsTable
  workflowStep: WorkflowStepTable
  workflowStepHistory: WorkflowStepHistoryTable
  workflowVersions: WorkflowVersionsTable
  workflowStorage: WorkflowStorageTable
  agentThreads: AgentThreadsTable
  agentMessage: AgentMessageTable
  agentToolCall: AgentToolCallTable
  agentWorkingMemory: AgentWorkingMemoryTable
  agentRun: AgentRunTable
  agentRunScore: AgentRunScoreTable
  pikkuDeployments: PikkuDeploymentsTable
  pikkuDeploymentFunctions: PikkuDeploymentFunctionsTable
  secrets: SecretsTable
  secretKekSalts: KekSaltsTable
  secretsAudit: SecretsAuditTable
  credentials: CredentialsTable
  credentialKekSalts: KekSaltsTable
  credentialsAudit: CredentialsAuditTable
  pikkuUserSessions: UserSessionsTable
  webhookDelivery: WebhookDeliveryTable
  webhookDeliveryAttempt: WebhookDeliveryAttemptTable
  webhookReceipt: WebhookReceiptTable
  virtualUserRun: VirtualUserRunTable
  virtualUserRunStep: VirtualUserRunStepTable
  virtualUserSchedule: VirtualUserScheduleTable
  audit: AuditTable
  pikkuAnalyticsEvents: PikkuAnalyticsEventsTable
}
