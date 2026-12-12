export {
  HarnessInfraError,
  isFinding,
  SEVERITIES,
  type Finding,
  type InfraKind,
  type Severity,
} from './finding.js'
export { redact } from './redact.js'
export {
  cleanOutput,
  runCli,
  trimOutput,
  type RunCliOptions,
} from './run-cli.js'
export {
  clearOrphan,
  clearOrphans,
  groupAlive,
  isAlive,
  processStartTime,
  readLock,
  removeLock,
  stopGroup,
  trackGroup,
  untrackGroup,
  writeLock,
  type OrphanOutcome,
  type ProcessLock,
} from './process-group.js'
export { gitIn, type Git } from './git.js'
export {
  guardWrites,
  headOf,
  snapshotTree,
  type TreeSnapshot,
} from './write-guard.js'
export { commitFixes, fixCommitMessage } from './commit.js'
export {
  atOrAbove,
  formatFeedback,
  formatFinding,
  type GateFindings,
} from './feedback.js'
export {
  createGateWire,
  stageOf,
  toolLocksIn,
  type GateStage,
  type HarnessTools,
} from './gate.js'
export {
  isProviderAuth,
  isProviderLimit,
  isProviderQuota,
  isProviderUnreachable,
  MAX_NETWORK_TRIES,
  networkWaitMs,
  PROVIDER_AUTH_PATTERNS,
  PROVIDER_LIMIT_PATTERNS,
  PROVIDER_QUOTA_PATTERNS,
  providerAuthMessage,
  providerQuotaMessage,
  providerRefusalOf,
  retryAfterMsOf,
  type ProviderRefusal,
} from './provider-limit.js'
export {
  HARNESS_RUN,
  runGateOnce,
  runHarness,
  type AgentOutcome,
  type GateAgentRun,
  type GateFields,
  type GateRunContext,
  type HarnessAgent,
  type HarnessCompletion,
  type HarnessBeforeGates,
  type HarnessEvent,
  type HarnessEventStatus,
  type HarnessFix,
  type HarnessGateAgentRunner,
  type HarnessNote,
  type HarnessPolicy,
  type HarnessResult,
  type HarnessStatus,
  type RunHarnessOptions,
  type HarnessWorkflowWire,
} from './engine.js'
export {
  harnessRunExtension,
  RUN_HARNESS_METHOD,
  type HarnessRunRequest,
  type HarnessRunSetup,
} from './host.js'
export {
  parseReferenceManifest,
  readReferences,
  REFERENCE_ID,
  REFERENCE_MANIFEST,
  REFERENCES_DIR,
} from './references.js'
