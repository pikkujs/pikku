import { pikkuSessionlessFunc } from '#pikku/function'
import {
  isDependencyDown,
  readEffects,
  recordEffect,
  type ChaosLedgerEntry,
} from './chaos-ledger.js'

const DEFAULT_LEDGER_DIR = '/tmp/pikku-chaos'

const ledgerDir = async (variables: {
  get: (name: string) => Promise<string | undefined> | string | undefined
}): Promise<string> =>
  (await variables.get('CHAOS_LEDGER_DIR')) ?? DEFAULT_LEDGER_DIR

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The shared shape every chaos step accepts.
 *
 * Failure is expressed two ways because they answer different questions.
 * `failAttemptsBelow` is deterministic — it reads the durable `attemptCount`,
 * so a replay reaches the same verdict and the step is a clean model of
 * self-healing flakiness. `dependency` reads an external file switch, so a
 * dependency can be held down across many attempts and healed by hand mid-run,
 * which is the only way to observe a retry succeed for a reason the workflow
 * did not already know at planning time.
 */
export type ChaosInput = {
  /** Ledger key — the identity of the side effect being performed. */
  key: string
  /** Block for this long before returning, to open a window for a kill. */
  delayMs?: number
  /** Only delay while the durable attempt count is below this. */
  delayAttemptsBelow?: number
  /** Fail while the durable attempt count is below this. */
  failAttemptsBelow?: number
  /** Fail on every attempt, forever. */
  failAlways?: boolean
  /** Fail while the file switch `down-<dependency>` exists. */
  dependency?: string
  /** Echoed back in the output, so a workflow can thread a value through. */
  echo?: string
}

export type ChaosOutput = {
  key: string
  attempt: number
  echo?: string
  /** How many times this key's body has run, across every restart. */
  totalEffects: number
}

/**
 * Records a side effect, then optionally stalls and/or fails.
 *
 * The ledger write happens BEFORE the failure check on purpose: a step that
 * fails after touching the world is exactly the case compensation exists for,
 * and recording only successes would hide the double-effect bugs this is
 * meant to catch.
 */
const performEffect = async (
  dir: string,
  data: ChaosInput,
  runId: string,
  invocationId: string | undefined,
  attempt: number,
  trace?: { traceId: string; spanId: string }
): Promise<ChaosOutput> => {
  await recordEffect(dir, {
    key: data.key,
    runId,
    invocationId,
    attempt,
    at: Date.now(),
    detail: data.echo,
    traceId: trace?.traceId,
    spanId: trace?.spanId,
  } satisfies ChaosLedgerEntry)

  if (data.delayMs && attempt < (data.delayAttemptsBelow ?? Infinity)) {
    await wait(data.delayMs)
  }

  if (data.failAlways) {
    throw new Error(`chaos:${data.key} is configured to always fail`)
  }
  if (data.dependency && (await isDependencyDown(dir, data.dependency))) {
    throw new Error(
      `chaos:${data.key} dependency '${data.dependency}' is down (attempt ${attempt})`
    )
  }
  if (data.failAttemptsBelow && attempt < data.failAttemptsBelow) {
    throw new Error(
      `chaos:${data.key} transient failure on attempt ${attempt} of ${data.failAttemptsBelow}`
    )
  }

  const totalEffects = (await readEffects(dir)).filter(
    (e) => e.key === data.key
  ).length
  return { key: data.key, attempt, echo: data.echo, totalEffects }
}

/**
 * Plan a fan-out of `shards` independent shards: one entry per zero-based
 * index with the delay and failure settings its `chaosStep` should get. A DSL
 * workflow body cannot build the list or branch per item, so it asks this
 * step. It records no effect, so it never shows up in the ledger.
 */
export const chaosShardPlan = pikkuSessionlessFunc<
  {
    shards: number
    poisonShard?: number
    shardDelayMs?: number
    slowShards?: number[]
    slowShardDelayMs?: number
  },
  {
    shards: Array<{
      index: number
      delayMs?: number
      delayAttemptsBelow?: number
      failAlways: boolean
    }>
  }
>({
  description: 'Plan the shards of a fan-out, with per-shard delay and failure',
  func: async (_services, data) => ({
    shards: Array.from({ length: Math.max(0, data.shards) }, (_, index) =>
      data.slowShards?.includes(index)
        ? {
            index,
            delayMs: data.slowShardDelayMs,
            delayAttemptsBelow: 2,
            failAlways: index === data.poisonShard,
          }
        : {
            index,
            delayMs: data.shardDelayMs,
            failAlways: index === data.poisonShard,
          }
    ),
  }),
})

/**
 * The single configurable work step every chaos workflow is built from.
 *
 * One function rather than a family of near-identical ones: the interesting
 * variable in a reliability test is the *shape of the workflow around* the
 * step, not the step itself, and a single well-known RPC name keeps the graphs
 * comparable.
 */
export const chaosStep = pikkuSessionlessFunc<ChaosInput, ChaosOutput>({
  description:
    'Perform a recorded side effect with injectable delay and failure',
  expose: true,
  func: async ({ variables }, data, { workflowStep, trace }) =>
    performEffect(
      await ledgerDir(variables),
      data,
      workflowStep?.runId ?? 'no-run',
      workflowStep?.invocationId,
      workflowStep?.attemptCount ?? 0,
      trace
    ),
  compensate: async ({ variables }, data, { workflowStep, trace }) => {
    await recordEffect(await ledgerDir(variables), {
      key: `undo:${data.key}`,
      runId: workflowStep?.runId ?? 'no-run',
      attempt: 0,
      at: Date.now(),
      traceId: trace?.traceId,
      spanId: trace?.spanId,
    })
  },
})

/**
 * The compensating half of a saga pair. Distinct from `chaosStep` only so that
 * `onError` targets read as compensation at the call site and in the graph.
 *
 * `key` is optional because it has to be. A step's `onError` handler is invoked
 * with `{ error: { message } }` and nothing else — not the failed step's input —
 * so when this runs as compensation it cannot be told which entity to undo, and
 * a required `key` makes the handler itself fail schema validation. Called
 * directly through `workflow.do` the caller supplies one, and the run id is the
 * fallback identity for the compensation-fired assertion.
 */
export const chaosCompensate = pikkuSessionlessFunc<
  { key?: string; error?: { message?: string } },
  { compensated: string }
>({
  description: 'Record a compensating action for a failed step',
  expose: true,
  func: async ({ variables }, data, { workflowStep, trace }) => {
    const runId = workflowStep?.runId ?? 'no-run'
    const compensated = data.key ?? `run:${runId}`
    await recordEffect(await ledgerDir(variables), {
      key: `compensate:${compensated}`,
      runId,
      invocationId: workflowStep?.invocationId,
      attempt: 0,
      at: Date.now(),
      detail: data.error?.message,
      traceId: trace?.traceId,
      spanId: trace?.spanId,
    })
    return { compensated }
  },
})

/** Reads the ledger back, so a test can assert on effects without file access. */
export const chaosReadLedger = pikkuSessionlessFunc<
  { key?: string; keyContains?: string; runId?: string },
  { entries: ChaosLedgerEntry[]; count: number }
>({
  description: 'Read recorded chaos side effects',
  expose: true,
  func: async ({ variables }, { key, keyContains, runId }) => {
    const entries = (await readEffects(await ledgerDir(variables))).filter(
      (e) =>
        (!key || e.key === key) &&
        (!keyContains || e.key.includes(keyContains)) &&
        (!runId || e.runId === runId)
    )
    return { entries, count: entries.length }
  },
})

/** A request that enqueues a job: the first hop of the trace chain. */
export const chaosTraceKickoff = pikkuSessionlessFunc<
  { tag: string },
  { traceId: string }
>({
  description: 'Enqueue a job that starts a workflow, and report the trace',
  expose: true,
  func: async ({ queueService }, { tag }, { trace }) => {
    await queueService!.add('chaos-trace', { tag })
    return { traceId: trace!.traceId }
  },
})

/** The job the request enqueued, or the one a workflow step enqueued. */
export const chaosTraceJob = pikkuSessionlessFunc<
  { tag: string; fromStep?: boolean },
  void
>({
  description: 'Record the job, then start the workflow unless a step sent it',
  func: async ({ variables }, { tag, fromStep }, { rpc, trace }) => {
    await recordEffect(await ledgerDir(variables), {
      key: `${fromStep ? 'step-job' : 'job'}:${tag}`,
      runId: 'no-run',
      attempt: 0,
      at: Date.now(),
      traceId: trace?.traceId,
      spanId: trace?.spanId,
    })
    if (!fromStep) {
      await rpc.startWorkflow('chaosTraceChainWorkflow', { tag })
    }
  },
})

/** A workflow step that enqueues a job of its own. */
export const chaosTraceEnqueue = pikkuSessionlessFunc<{ tag: string }, void>({
  description: 'Enqueue a job from inside a workflow step',
  func: async ({ queueService }, { tag }) => {
    await queueService!.add('chaos-trace', { tag, fromStep: true })
  },
})

/** The trace a run has stored, read back from whichever process is alive. */
export const chaosRunTrace = pikkuSessionlessFunc<
  { runId: string },
  { traceparent?: string; status?: string }
>({
  description: 'Read the trace and status stored on a run',
  expose: true,
  func: async ({ workflowService }, { runId }) => {
    const run = await workflowService!.getRun(runId)
    return { traceparent: run?.wire?.traceparent, status: run?.status }
  },
})
