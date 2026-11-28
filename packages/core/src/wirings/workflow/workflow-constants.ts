import type { StepStatus, WorkflowStatus } from './workflow.types.js'

/**
 * How many times a failed step is retried when neither the step nor the app's `workflow.retries` config says.
 */
export const DEFAULT_STEP_RETRIES = 5

/** Statuses from which a run never advances again on its own. */
export const WORKFLOW_END_STATES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'suspended',
  'compensated',
  'compensation_failed',
])

/** Statuses a run cannot leave at all. */
export const WORKFLOW_TERMINAL_STATES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'compensated',
  'compensation_failed',
])

/**
 * The statuses a run may be in for `updateRunStatus` to move it to each one.
 * An unwind's own writes name their sources instead: see
 * `UNWIND_ENTRY_STATUSES`.
 */
export const RUN_STATUS_SOURCES: Readonly<
  Record<WorkflowStatus, readonly WorkflowStatus[]>
> = {
  running: ['running', 'suspended'],
  suspended: ['running', 'suspended'],
  completed: ['running', 'suspended'],
  failed: ['running', 'suspended', 'failed'],
  cancelling: ['running', 'suspended'],
  cancelled: ['running', 'suspended'],
  compensating: ['running', 'suspended'],
  compensated: ['compensating'],
  compensation_failed: ['compensating'],
}

/**
 * The statuses a step may be in for each kind of write to apply. `unsettled` is
 * for the outcome of a step nothing has to be running: a sleep, a step refused
 * before it started, and a compensation row settled without a function.
 *
 * `inFlight` is a step whose function has not ended, which a lease may hold: a
 * store takes a step in one of these only once its lease has lapsed.
 */
export const STEP_SOURCES = {
  /** `running` too: a claim moves the step there before it is marked. */
  running: ['pending', 'scheduled', 'running'],
  scheduled: ['pending', 'scheduled'],
  outcome: ['running', 'cancelling'],
  unsettled: ['pending', 'scheduled', 'running', 'cancelling'],
  cancelling: ['running'],
  /** A gate a cancel ends, which waits with no function running. */
  gate: ['running'],
  /** The failure of a step that stopped for a cancel, to be relabelled. */
  stopped: ['failed'],
  retry: ['running', 'failed'],
  /** A step no dispatch has taken yet. */
  unclaimed: ['pending', 'scheduled'],
  /** A lost step a claim may run again. */
  lost: ['running'],
  /** A child run, a branch or a lease, which only work in flight takes. */
  inFlight: ['running', 'cancelling'],
} as const satisfies Record<string, readonly StepStatus[]>

/**
 * The only statuses a dispatch may take a step from. One it does not know is
 * left alone.
 */
export const CLAIMABLE_STEP_STATUSES: ReadonlySet<string> = new Set<StepStatus>(
  ['pending', 'scheduled', 'running', 'failed']
)

/**
 * The statuses of a run that only a driver moves on, so recovery looks for runs
 * in them and drives each under its lease.
 */
export const DRIVEN_RUN_STATUSES: readonly WorkflowStatus[] = [
  'cancelling',
  'compensating',
]

export const isRunDriven = (status: string | undefined): boolean =>
  (DRIVEN_RUN_STATUSES as readonly (string | undefined)[]).includes(status)

/** Step statuses that mean the step has not settled yet. */
export const STEP_IN_FLIGHT_STATES: ReadonlySet<StepStatus> = new Set([
  'pending',
  'scheduled',
  'running',
  'cancelling',
])

/** Whether a step's function has not ended, so a lease may hold it. */
export const isStepExecuting = (status: string): boolean =>
  (STEP_SOURCES.inFlight as readonly string[]).includes(status)

export const NO_COMPENSATE_STATE_PREFIX = 'noCompensate:'

export const MILESTONE_STEP_PREFIX = '__milestone__:'

export const milestoneStepName = (name: string): string =>
  `${MILESTONE_STEP_PREFIX}${name}`

export const isMilestoneStepName = (stepName: string): boolean =>
  stepName.startsWith(MILESTONE_STEP_PREFIX)

/**
 * True for a run that will never move again, whatever arrives for it.
 *
 * Worth checking before doing anything with an orchestrator message, because
 * such a message is routine rather than exceptional: the queue is
 * at-least-once, the relay re-dispatches on purpose, and a run can settle
 * while a message for it is still in flight. Replaying one is not free —
 * `runWorkflowJob` takes the run lease and re-enters the workflow body, and a
 * body re-entered after its run failed can park on a wait that nothing will
 * ever satisfy, holding the lock and the connection under it until something
 * external gives up. Every leaked advisory lock seen in production traced back
 * to that: a granted lock, an idle session, and a run already `failed`.
 *
 * Note `suspended` is deliberately absent. It ends a run's *current* pass but
 * not the run, which resumes when its approval or signal arrives.
 */
export const isRunSettled = (status: string): boolean =>
  WORKFLOW_TERMINAL_STATES.has(status)

/**
 * True for a run its own pass must no longer write an outcome for. That is a
 * settled run, or one being cancelled or unwinding, which moves on its own.
 */
export const isRunStopped = (status: string): boolean =>
  isRunSettled(status) || status === 'cancelling' || status === 'compensating'

/** The recorded cause of a run that was cancelled, kept while it unwinds. */
export const WORKFLOW_CANCELLED_CODE = 'WORKFLOW_CANCELLED'

/**
 * The statuses a failure may start unwinding from. A cancelled run's unwind is
 * its cancel's to start, and `completed` is a child its parent is undoing.
 */
export const UNWIND_ENTRY_STATUSES: readonly WorkflowStatus[] = [
  'running',
  'suspended',
  'failed',
  'completed',
]

const CANCEL_UNWIND_STATES: ReadonlySet<string> = new Set([
  'compensating',
  'compensated',
  'compensation_failed',
])

/**
 * True for a run that was cancelled, including while it is cancelling or
 * unwinds for that cancel. A run unwinding after a failure was not.
 */
export const isRunCancelled = (run: {
  status: string
  error?: { code?: string }
}): boolean =>
  run.status === 'cancelled' ||
  run.status === 'cancelling' ||
  (CANCEL_UNWIND_STATES.has(run.status) &&
    run.error?.code === WORKFLOW_CANCELLED_CODE)

/** True for a run that starts no more forward steps: cancelled or being cancelled, unwinding or unwound. */
export const isRunClosedToSteps = (status: string): boolean =>
  status === 'cancelled' ||
  status === 'cancelling' ||
  CANCEL_UNWIND_STATES.has(status)

/** The longest a step in another process takes to learn its run was cancelled. */
export const WORKFLOW_CANCEL_CHECK_MS = 20_000

/** The longest a step deadline waits to learn how its run stands. */
export const DEADLINE_RUN_READ_MS = 5_000

export const WORKFLOW_POLL_MIN_MS = 10

export const WORKFLOW_POLL_FACTOR = 1.6

export const WORKFLOW_CHILD_POLL_MAX_MS = 500

/** Idle window before a `running` run with nothing in flight is treated as stalled. */
export const DEFAULT_STALLED_RUN_MS = 5 * 60_000

/** Runs re-driven per `recoverStalledRuns` call, so one sweep is bounded. */
export const DEFAULT_STALLED_RUN_LIMIT = 100

/**
 * How long a step may sit `pending` before the relay assumes its dispatch was
 * lost. This is a bet that no healthy queue takes this long to move a job from
 * `pending` to `running`; set it above the observed p99 of that latency.
 */
export const DEFAULT_UNDISPATCHED_STEP_MS = 30_000

/** Steps re-driven per `relayUndispatchedSteps` call, so one tick is bounded. */
export const DEFAULT_UNDISPATCHED_STEP_LIMIT = 100

/** How far past its wake time a sleep sits before a sweep decides its timer is lost. */
export const SLEEP_WAKE_GRACE_MS = 5_000

/** `scheduled` steps read per query, so a sweep pages rather than loads them all. */
export const SCHEDULED_STEP_PAGE_SIZE = 200

/** How often a long-running host sweeps for lost work, after its startup pass. */
export const DEFAULT_RECOVERY_INTERVAL_MS = 30_000

/** Idle window `startRecovery` treats as stalled; the run's lease is what makes it safe. */
export const DEFAULT_RECOVERY_STALLED_MS = 30_000

/** First wait before a step already re-dispatched once is re-dispatched again. */
export const REDISPATCH_BACKOFF_MS = 30_000

/** Ceiling on the doubling backoff, so a permanently stuck step still gets swept. */
export const REDISPATCH_BACKOFF_MAX_MS = 10 * 60_000

/**
 * How long a claim on a step is good for when the queue it was dispatched
 * through declares no duration of its own. Sits above the queue's own lock so
 * the two never disagree about who owns the job.
 */
export const DEFAULT_STEP_LEASE_MS = 60_000

/**
 * The refresh interval below which a lease is short enough to be worth saying
 * so. It is a warning threshold, not a floor: applied as one it would push the
 * first refresh past the expiry of any lease under three times this, which is how a
 * step ends up claimed twice.
 */
export const STEP_LEASE_REFRESH_MIN_MS = 1_000

/**
 * Whether an executing step is still owned by the dispatch that claimed it.
 *
 * No lease at all counts as live: a store that records none has no way to tell
 * an abandoned step from a working one, so it keeps the older, safer rule that
 * a `running` step is never taken from underneath its holder.
 */
export const isStepLeaseLive = (
  leaseExpiresAt: Date | null | undefined,
  now: number = Date.now()
): boolean => leaseExpiresAt == null || leaseExpiresAt.getTime() > now

/**
 * How long an orchestrator message that found its run held waits before it
 * wakes the run again. Long enough for the holder's pass to finish, short
 * enough that the run does not visibly stall behind it.
 */
export const RUN_LEASE_RETRY_MS = 1_000

/** Bound on the in-process backoff map, so a long-lived process cannot grow it without bound. */
export const REDISPATCH_BACKOFF_MAX_ENTRIES = 10_000

export {
  COMPENSATION_STEP_SUFFIX,
  compensationStepName,
  forwardStepName,
  isCompensationStepName,
} from '../../compensation-name.js'
