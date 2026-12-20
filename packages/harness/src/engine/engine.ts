import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AnalyticsLog } from '@pikku/core/analytics'
import type {
  PikkuHarness,
  PikkuHarnessGate,
  PikkuHarnessGateAgent,
  PikkuHarnessGateWire,
} from '../harness.types.js'
import { getDurationInMilliseconds } from '@pikku/core/utils'
import type {
  PikkuWorkflowWire,
  WorkflowApprovalOptions,
} from '@pikku/core/workflow'
import { z } from 'zod'
import { commitFixes, fixCommitMessage } from './commit.js'
import {
  atOrAbove,
  failingKey,
  formatFeedback,
  type GateFindings,
} from './feedback.js'
import { clearOrphans } from './process-group.js'
import { type Finding, HarnessInfraError, type InfraKind } from './finding.js'
import { redact } from './redact.js'
import type { RunCliOptions } from './run-cli.js'
import {
  createGateWire,
  stageOf,
  toolLocksIn,
  type GateStage,
  type HarnessTools,
} from './gate.js'
import { gitIn } from './git.js'
import {
  allowedBy,
  guardWrites,
  headOf,
  snapshotTree,
  type TreeSnapshot,
} from './write-guard.js'
import { isProviderUnreachable } from './provider-limit.js'

export type HarnessPolicy = {
  /**
   * Agent turns before the run gives up. Defaults to 2. The first turn that leaves work uncommitted is
   * not counted: no gate saw it, so the agent would otherwise lose a turn without hearing the gates.
   */
  tries?: number
  /** Stop when an attempt fails with exactly the findings of the one before. Defaults to true. */
  stopOnRepeat?: boolean
  /** Longest feedback message sent to the agent. Defaults to 6000. */
  feedbackMaxChars?: number
  /**
   * Who may waive a finding of a gate's `waivable` rules, and how long the run waits for them.
   * Defaults to a signed-in user who did not start the run, within a day.
   */
  waive?: Omit<WorkflowApprovalOptions, 'schema'>
  /**
   * Who may answer the agent's question, and how long the run waits for them. With it, a turn that
   * ends as `needs-answer` parks the run on an approval; the answer becomes the next turn's feedback and
   * the turn does not count against `tries`. Expired, the run ends as `needs-answer`. Without it, a
   * question ends the run.
   */
  ask?: Omit<WorkflowApprovalOptions, 'schema'>
}

/** What a workflow run is started with to be a harness run: `{ type: HARNESS_RUN }` as its wire. */
export const HARNESS_RUN = 'harness'

export type AgentOutcome = 'done' | 'needs-answer' | 'failed'

type ResearchTools = {
  operations: readonly string[]
  execute: (operation: string) => Promise<unknown>
}

type ResearchProject = { organizationId: string; projectId: string }

export type HarnessAgent = (input: {
  research?: ResearchTools
  attempt: number
  feedback?: string
}) => Promise<{
  outcome: AgentOutcome
  /** The agent's last words, when it has any. */
  text?: string
}>

/** What a gate agent judges: the attempt's commits, against `base`. */
export type GateAgentRun = {
  worktree: string
  base: string
  attempt: number
  changeId: string
  /** The harness run: a review of a later run is never the same session. */
  runId: string
  /** What the harness run was started with. */
  input: unknown
  signal?: AbortSignal
}

/**
 * Runs a declared gate agent (a model reading the change with the agent's
 * `goal`) and returns what it found. Throws a HarnessInfraError when the model
 * gives no answer, so the run ends as `infra` instead of passing without it.
 */
export type HarnessGateAgentRunner = (
  agent: PikkuHarnessGateAgent,
  run: GateAgentRun
) => Promise<Finding[]>

/**
 * Work the host does before the gates of an attempt, such as generating files they read. It runs as one step of the
 * run. When it returns findings they go back to the agent in place of the gates'; a HarnessInfraError it throws ends
 * the run as `infra`. What it changes in the worktree it commits itself.
 */
export type HarnessBeforeGates = {
  /** Names its step, its events and its findings. */
  name: string
  run: (input: {
    worktree: string
    base: string
    attempt: number
    changeId: string
    signal?: AbortSignal
  }) => Promise<Finding[]>
}

/** What a fixer gate's commit message is built from. */
export type HarnessFix = {
  gate: string
  changeId: string
  /** What was fixed, in one line. */
  message: string
}

export type HarnessEventStatus =
  'ok' | 'fail' | 'infra' | 'error' | 'needs-answer'

export type HarnessEvent = {
  name: string
  gate?: string
  attempt: number
  status: HarnessEventStatus
  durationMs: number
}

export type HarnessNote = { gate: string; attempt: number; finding: Finding }

export type HarnessStatus =
  'done' | 'gave-up' | 'repeated' | 'infra' | 'needs-answer' | 'failed'

export type HarnessResult = {
  status: HarnessStatus
  attempts: number
  /** Every message sent to the agent, in order. */
  feedbackHistory: string[]
  /** Findings below their gate's `failOn`, from every attempt; never sent to the agent. */
  notes: HarnessNote[]
  /** The failing findings of the last attempt, when it failed. */
  failing?: GateFindings[]
  /**
   * What could not give an answer, when the run ended as `infra`: a gate, a commit, or `agent` (the
   * agent could not run, such as a provider usage limit). `retryAfterMs` is set when the failing
   * service said how long to wait, so a caller can schedule the retry.
   */
  infra?: {
    gate: string
    kind: InfraKind
    message: string
    retryAfterMs?: number
    /** The model provider could not be reached (no network): not a usage limit, though waited out the same way. */
    network?: true
  }
}

/**
 * The wire a harness run drives. A step is a closure, recorded as an inline step of the run, so it
 * is more than a workflow wire has: a workflow's own wire takes a named function, never a closure.
 * The host of a harness run (a run extension on the workflow service) provides it.
 */
export type HarnessWorkflowWire = Pick<
  PikkuWorkflowWire,
  'approval' | 'getRun'
> & {
  /**
   * Set by the run extension, which builds this wire only for a workflow whose graph declares the
   * `runHarness` wire method. It is what lets a harness workflow run as a child of another
   * workflow, whose run carries a `workflow` wire rather than a `harness` one.
   */
  harnessWorkflow?: true
  do: <T>(
    stepName: string,
    fn: () => Promise<T> | T,
    options?: { retries?: number }
  ) => Promise<T>
}

/** What `markDone` is told. `runId` is the same on every call of a run, so it can key the effect. */
export type HarnessCompletion = {
  runId: string
  changeId: string
  attempt: number
}

export type RunHarnessOptions = {
  /**
   * Default: judge Git commits. Only a trusted host providing its own isolated agent
   * environment and read-only verifier inputs may opt into isolated output checks.
   * This flag does not create a sandbox. Never accept it from a run's input.
   */
  workspace?: 'git' | 'isolated'
  research?: ResearchProject & {
    grant: {
      forConsumer: (
        run: ResearchProject & { purpose: 'research'; runId: string }
      ) => ResearchTools
      revoke: () => void
    }
  }
  worktree: string
  base: string
  /** Identifies what is being built: a gate's wire and the fix commits' `Change-Id:` trailer. Defaults to the run's id. */
  changeId?: string
  /**
   * The message of a fixer gate's commit. Defaults to `fixCommitMessage`. It must contain the fix's
   * `message`, which tells one attempt's commit from another's; without it the run ends as `infra`.
   */
  commitMessage?: (fix: HarnessFix) => string
  /** What the checks of an earlier run of this change found: the first message, instead of a plain one. */
  feedback?: string
  /** The declared harness to run: its gates, listed by reference, run in their stages. */
  harness: Pick<PikkuHarness, 'name' | 'gates' | 'writes' | 'policy'>
  policy?: HarnessPolicy
  /** The tools pinned for the run, found once when it starts so a replay uses the same ones. */
  tools?: HarnessTools
  /** What a gate's `func` gets as its services. */
  services: unknown
  agent: HarnessAgent
  /**
   * The wire of the harness run the engine runs in: every agent turn, gate run and commit is an
   * inline step of it, and a waiver is an approval on it.
   */
  workflow: HarnessWorkflowWire
  /** Where each tool a gate runs records its duration and exit code (`harness.cli`). */
  analytics?: Pick<AnalyticsLog, 'record'>
  onEvent?: (event: HarnessEvent) => void
  /**
   * Runs the harness's gate agents. They run after every gate of an attempt
   * passed, one at a time, so a model reads only work the cheap gates found
   * nothing wrong with. A harness that lists a gate agent needs it.
   */
  gateAgent?: HarnessGateAgentRunner
  /**
   * Called after an attempt passes every gate. A run that stops before this step is recorded calls it
   * again, so it must be safe to repeat: key what it does on `runId`.
   */
  markDone: (completion: HarnessCompletion) => Promise<void>
  /** Where gates keep their own files; defaults to `pikku-harness/` in the worktree's git dir. */
  scratch?: string
  gitBinary?: string
  /** Stops the run: a gate running then is stopped (its tools too) and the run ends as `infra` (`aborted`). */
  signal?: AbortSignal
  /** Run before the gates of every attempt the agent committed. */
  beforeGates?: HarnessBeforeGates
}

const DEFAULT_TRIES = 2
const DEFAULT_WAIVE: Omit<WorkflowApprovalOptions, 'schema'> = {
  approvers: 'not-initiator',
  expiry: '1d',
}
/** A person's answer to a waiver: `waive: false` keeps the finding failing. */
const WAIVE_DECISION = z.object({ waive: z.boolean() })
const ANSWER = z.object({ answer: z.string().min(1) })

const isGate = (entry: unknown): entry is PikkuHarnessGate =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as { func?: unknown }).func === 'function'

const isGateAgent = (entry: unknown): entry is PikkuHarnessGateAgent =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as { goal?: unknown }).goal === 'string' &&
  typeof (entry as { model?: unknown }).model === 'string'

/**
 * The gates and gate agents of a declared harness. A harness may name a gate
 * or override its `failOn`, which the inspector reads; this engine runs only
 * what it is handed, so each entry must be the gate or gate agent itself, and
 * a gate agent needs a runner.
 */
const gatesOf = (
  harness: RunHarnessOptions['harness'],
  runner: HarnessGateAgentRunner | undefined
): {
  gates: PikkuHarnessGate[]
  late: PikkuHarnessGate[]
  agents: PikkuHarnessGateAgent[]
} => {
  const gates: PikkuHarnessGate[] = []
  const late: PikkuHarnessGate[] = []
  const agents: PikkuHarnessGateAgent[] = []
  for (const entry of harness.gates) {
    if (isGate(entry)) (entry.afterGates ? late : gates).push(entry)
    else if (isGateAgent(entry) && runner) agents.push(entry)
    else
      throw new Error(
        isGateAgent(entry)
          ? `Harness ${harness.name} lists the gate agent ${entry.name}, and the run was given nothing to run gate agents with`
          : `Harness ${harness.name} lists ${typeof entry === 'string' ? entry : entry.name} by name, with an override or as a gate agent; the engine runs gates listed by reference`
      )
  }
  return { gates, late, agents }
}

const validate = (
  harness: RunHarnessOptions['harness'],
  gates: { name: string }[],
  policy: HarnessPolicy | undefined,
  beforeGates: HarnessBeforeGates | undefined
) => {
  const reserved = [CLEAN_TREE, AGENT, WRITES]
  if (beforeGates) {
    if (reserved.includes(beforeGates.name))
      throw new Error(`Step name ${beforeGates.name} is kept for the engine`)
    reserved.push(beforeGates.name)
  }
  const names = new Set<string>()
  for (const gate of gates) {
    if (names.has(gate.name))
      throw new Error(
        `Harness ${harness.name} has two gates named ${gate.name}`
      )
    if (reserved.includes(gate.name))
      throw new Error(`Gate name ${gate.name} is kept for the engine`)
    names.add(gate.name)
  }
  const tries = policy?.tries ?? harness.policy?.tries ?? DEFAULT_TRIES
  if (!Number.isInteger(tries) || tries < 1)
    throw new Error(`Harness ${harness.name} needs tries of 1 or more`)
}

/** A run that ends without a verdict. */
class Stop {
  constructor(readonly infra: NonNullable<HarnessResult['infra']>) {}
}

/** What the write guard compares against: the tree and HEAD before a stage. */
type GuardBaseline = { head: string; tree: TreeSnapshot }

type GateOutcome = { findings: Finding[]; changed: string[] }

const timeoutOf = (gate: PikkuHarnessGate) =>
  gate.workflowTimeout === undefined
    ? undefined
    : getDurationInMilliseconds(gate.workflowTimeout)

/** How long a timed-out gate gets to stop once its signal is aborted. */
const STOP_GRACE_MS = 5_000

const delay = (ms: number, keep: (timer: NodeJS.Timeout) => void) =>
  new Promise<'expired'>((done) => keep(setTimeout(() => done('expired'), ms)))

/** What a gate's wire holds besides what the engine builds for each run of it. */
export type GateFields = Omit<
  PikkuHarnessGateWire,
  'runCli' | 'signal' | 'tool'
>

/** What a run of a gate is given beside its wire's fields. */
export type GateRunContext = {
  services: unknown
  tools: HarnessTools
  /** The run's own stop signal. */
  stop?: AbortSignal
  onRun?: RunCliOptions['onRun']
}

/**
 * One run of a gate's `func` with its wire. Once its `workflowTimeout` has passed the wire's signal
 * is aborted, which stops any tool it started through `runCli`, and the run fails as `timeout` after
 * the gate has stopped (or after a grace period), so the write guard and a retry never race a tool
 * still running. The run's own `stop` signal aborts the wire's signal too; the tool then throws
 * `aborted`. First, a tool an earlier run of the gate left running when its process died (found by
 * its lock in the gate's scratch dir) is stopped, so a retried gate never runs beside it.
 */
export const runGateOnce = async (
  gate: PikkuHarnessGate,
  fields: GateFields,
  context: GateRunContext
): Promise<Finding[]> => {
  const { stop } = context
  const controller = new AbortController()
  if (stop?.aborted)
    throw new HarnessInfraError(
      'aborted',
      `Gate ${gate.name} was not run: the run was stopped`
    )
  await clearOrphans(toolLocksIn(fields.scratch), STOP_GRACE_MS)
  const stopped = () =>
    new HarnessInfraError(
      'aborted',
      `Gate ${gate.name} gave no verdict: the run was stopped`
    )
  if (stop?.aborted) throw stopped()
  const onStop = () => controller.abort()
  stop?.addEventListener('abort', onStop, { once: true })
  try {
    const findings = await runUntil(gate, fields, controller, context)
    // a gate that answers an aborted signal with no findings has not passed
    if (stop?.aborted) throw stopped()
    return findings
  } finally {
    stop?.removeEventListener('abort', onStop)
  }
}

const runUntil = async (
  gate: PikkuHarnessGate,
  fields: GateFields,
  controller: AbortController,
  { services, tools, onRun }: GateRunContext
): Promise<Finding[]> => {
  const running = gate.func(services, undefined, {
    gate: createGateWire(
      { ...fields, signal: controller.signal },
      tools,
      onRun
    ),
  })
  const limit = timeoutOf(gate)
  if (limit === undefined) return running
  let timer: NodeJS.Timeout | undefined
  try {
    const first = await Promise.race([
      running,
      delay(limit, (t) => (timer = t)),
    ])
    if (first !== 'expired') return first
  } finally {
    clearTimeout(timer)
  }
  controller.abort()
  try {
    await Promise.race([
      running.catch(() => undefined),
      delay(STOP_GRACE_MS, (t) => (timer = t)),
    ])
  } finally {
    clearTimeout(timer)
  }
  throw new HarnessInfraError(
    'timeout',
    `Gate ${gate.name} did not finish within ${limit} ms`
  )
}

/** Not a gate: the check that the agent committed its work, named like one in feedback. */
const CLEAN_TREE = 'clean-tree'
/** Not a gate: the check that the agent stayed inside the harness's `writes`. */
const WRITES = 'writes'
/** Not a gate: the name an agent infra error is reported under. */
const AGENT = 'agent'

const uncommittedFinding = (file: string): Finding => ({
  file,
  severity: 'high',
  rule: 'harness/uncommitted',
  message: 'uncommitted changes: commit them',
})

/**
 * Builds one change: the agent works, the gates judge, failing findings go back to the agent until
 * an attempt passes (`done`), the agent gets nowhere (`repeated`) or runs out of tries (`gave-up`).
 * A gate that cannot answer ends the run as `infra` without the agent hearing of it. It runs inside
 * a harness run and records each call as a step of it, so a replay of the run picks up from them.
 */
export const runHarness = async (
  options: RunHarnessOptions
): Promise<HarnessResult> => {
  const research = options.research
  if (!research) return driveHarness(options)
  const { grant } = research
  const stop = () => grant.revoke()
  const signal = options.signal
  if (signal?.aborted) stop()
  signal?.addEventListener('abort', stop, { once: true })
  try {
    return await driveHarness(options)
  } finally {
    signal?.removeEventListener('abort', stop)
    stop()
  }
}

const driveHarness = async (
  options: RunHarnessOptions
): Promise<HarnessResult> => {
  const {
    worktree,
    commitMessage = fixCommitMessage,
    harness,
    policy,
    tools = {},
    services,
    agent,
    workflow,
    analytics,
    onEvent,
    markDone,
    gitBinary,
    signal,
    beforeGates,
    gateAgent,
  } = options
  const { gates, late, agents } = gatesOf(harness, gateAgent)
  validate(harness, [...gates, ...late, ...agents], policy, beforeGates)
  const isolated = options.workspace === 'isolated'
  if (
    isolated &&
    (harness.writes ||
      agents.length ||
      [...gates, ...late].some((g) => g.writes.length))
  ) {
    throw new Error(
      'An isolated harness cannot use Git write policies, fixers or commit reviewers'
    )
  }
  const run = await workflow.getRun()
  if (run.wire?.type !== HARNESS_RUN && !workflow.harnessWorkflow)
    throw new Error(
      `runHarness runs only in a harness run: start the workflow with the wire { type: '${HARNESS_RUN}' }, not '${run.wire?.type}'`
    )
  const abortedResearch = (attempts: number): HarnessResult => ({
    status: 'infra',
    attempts,
    feedbackHistory,
    notes,
    infra: {
      gate: AGENT,
      kind: 'aborted',
      message: 'The research run was stopped',
    },
  })
  const feedbackHistory: string[] = options.feedback ? [options.feedback] : []
  const notes: HarnessNote[] = []
  if (options.research && signal?.aborted) return abortedResearch(0)
  const research = options.research?.grant.forConsumer({
    purpose: 'research',
    organizationId: options.research.organizationId,
    projectId: options.research.projectId,
    runId: run.id,
  })
  const changeId = options.changeId ?? run.id
  const tries = policy?.tries ?? harness.policy?.tries ?? DEFAULT_TRIES
  const stopOnRepeat = policy?.stopOnRepeat ?? true
  const feedbackMaxChars = policy?.feedbackMaxChars ?? 6000
  const scratchRoot =
    options.scratch ??
    (isolated
      ? join(worktree, 'pikku-harness')
      : join(
          (
            await gitIn(
              worktree,
              gitBinary
            )(['rev-parse', '--absolute-git-dir'])
          ).trim(),
          'pikku-harness'
        ))

  /**
   * An inline step of the run, timed and reported. `statusOf` reads the step's result. Only a gate
   * gets retries (its `workflowRetries`); an agent turn, a commit or a snapshot runs once.
   */
  const record = async <T>(
    name: string,
    meta: { attempt: number; gate?: string; retries?: number },
    fn: () => Promise<T>,
    statusOf: (result: T) => HarnessEventStatus = () => 'ok'
  ): Promise<T> => {
    const started = performance.now()
    const emit = (status: HarnessEventStatus) =>
      onEvent?.({
        name,
        ...(meta.gate === undefined ? {} : { gate: meta.gate }),
        attempt: meta.attempt,
        status,
        durationMs: Math.round(performance.now() - started),
      })
    try {
      const result: T = await workflow.do(name, fn, {
        retries: meta.retries ?? 0,
      })
      emit(statusOf(result))
      return result
    } catch (error) {
      emit(error instanceof HarnessInfraError ? 'infra' : 'error')
      throw error
    }
  }

  const infraStop = (gate: string, error: HarnessInfraError) =>
    new Stop({
      gate,
      kind: error.kind,
      message: redact(error.message),
      ...(error.retryAfterMs === undefined
        ? {}
        : { retryAfterMs: error.retryAfterMs }),
      ...(isProviderUnreachable(error.message)
        ? { network: true as const }
        : {}),
    })

  /**
   * With `writes`, the commit `base` named when the run began, recorded as a step: a base branch the
   * agent moves during the run changes nothing about what its work is judged against.
   */
  let base = options.base
  try {
    if (harness.writes)
      base = await workflow.do(
        'base',
        async () =>
          (
            await gitIn(
              worktree,
              gitBinary
            )(['rev-parse', '--verify', `${options.base}^{commit}`])
          ).trim(),
        { retries: 0 }
      )
  } catch (error) {
    if (!(error instanceof HarnessInfraError)) throw error
    return {
      status: 'infra',
      attempts: 0,
      feedbackHistory,
      notes,
      infra: infraStop('base', error).infra,
    }
  }

  /** Whether the work still stands on the base: without that a diff from it says nothing. */
  const standsOnBase = async () => {
    try {
      await gitIn(
        worktree,
        gitBinary
      )(['merge-base', '--is-ancestor', base, 'HEAD'])
      return true
    } catch (error) {
      if (error instanceof HarnessInfraError && error.exitCode === 1)
        return false
      throw error
    }
  }

  /**
   * The tree a stage's write guard compares against, recorded as a step: a gate that a restart runs
   * again is guarded against the tree as it was before its first run, so what that run wrote is
   * still seen (and committed) as its change.
   */
  const snapshot = async (name: string): Promise<GuardBaseline | undefined> => {
    if (isolated) return undefined
    const { head, entries } = await workflow.do(
      name,
      async () => ({
        head: await headOf(worktree, gitBinary),
        entries: [...(await snapshotTree(worktree, gitBinary)).entries()],
      }),
      { retries: 0 }
    )
    return { head, tree: new Map(entries) }
  }

  /**
   * Runs a gate as one step with its `workflowRetries`. Every run is guarded against `before`, the
   * tree as it was before the first run, with `writes` as the allowlist. Once the retries are spent
   * a HarnessInfraError stops the run and any other error is rethrown.
   */
  const runGate = async (
    gate: PikkuHarnessGate,
    attempt: number,
    before: GuardBaseline | undefined,
    writes: string[],
    stage: GateStage | 'recheck' | 'late' = stageOf(gate)
  ): Promise<GateOutcome> => {
    const scratch = join(scratchRoot, gate.name)
    await mkdir(scratch, { recursive: true })
    const fields: GateFields = {
      worktree,
      base,
      attempt,
      changeId,
      input: run.input,
      scratch,
    }
    const onRun: RunCliOptions['onRun'] = analytics
      ? ({ durationMs, exitCode }) =>
          void analytics.record({
            name: 'harness.cli',
            gate: gate.name,
            attempt,
            durationMs,
            exitCode,
          })
      : undefined
    try {
      return await record(
        `attempt-${attempt}:${stage}:${gate.name}`,
        { attempt, gate: gate.name, retries: gate.workflowRetries ?? 0 },
        async () => {
          const findings = await runGateOnce(gate, fields, {
            services,
            tools,
            ...(signal ? { stop: signal } : {}),
            ...(onRun ? { onRun } : {}),
          })
          const changed = before
            ? await guardWrites({
                worktree,
                before: before.tree,
                head: before.head,
                writes,
                gate: gate.name,
                gitBinary,
              })
            : []
          return { findings, changed }
        },
        ({ findings }) =>
          findings.some((finding) => atOrAbove(finding.severity, gate.failOn))
            ? 'fail'
            : 'ok'
      )
    } catch (error) {
      if (error instanceof HarnessInfraError) throw infraStop(gate.name, error)
      throw error
    }
  }

  /** Splits a gate's findings into failing ones and notes. */
  const judge = (
    gate: Pick<PikkuHarnessGate, 'name' | 'failOn'>,
    attempt: number,
    findings: Finding[],
    failing: GateFindings[]
  ) => {
    const fails = findings.filter((finding) =>
      atOrAbove(finding.severity, gate.failOn)
    )
    for (const finding of findings)
      if (!atOrAbove(finding.severity, gate.failOn))
        notes.push({ gate: gate.name, attempt, finding })
    if (fails.length) failing.push({ gate: gate.name, findings: fails })
  }

  /**
   * What the change's commits touch outside the harness's `writes`. The paths its gates write are
   * allowed too, since a fixer's commits are part of the change. It cannot be waived.
   */
  const outsideWrites = async (attempt: number): Promise<Finding[]> => {
    if (!harness.writes) return []
    const allowed = allowedBy([
      ...harness.writes,
      ...gates.flatMap((gate) => gate.writes),
    ])
    const check = record(
      `attempt-${attempt}:${WRITES}`,
      { attempt, gate: WRITES },
      async (): Promise<Finding[]> => {
        if (!(await standsOnBase()))
          return [
            {
              severity: 'high',
              rule: 'harness/history-rewritten',
              message: `the commit this work started from (${base}) is no longer in the branch's history: bring it back (for example \`git reset --soft ${base}\`) and commit your work on top of it`,
            },
          ]
        return (
          await gitIn(
            worktree,
            gitBinary
          )(['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'])
        )
          .split('\0')
          .filter((path) => path && !allowed(path))
          .map((file): Finding => ({
            file,
            severity: 'high',
            rule: 'harness/outside-writes',
            message: `the change may not touch this path: put it back as it was in ${base} and commit. Allowed: ${harness.writes!.join(', ')}`,
          }))
      },
      (found) => (found.length ? 'fail' : 'ok')
    )
    try {
      return await check
    } catch (error) {
      if (error instanceof HarnessInfraError) throw infraStop(WRITES, error)
      throw error
    }
  }

  const gatesIn = (stage: GateStage) =>
    gates.filter((gate) => stageOf(gate) === stage)

  const waivable = (gate: string, { rule }: Finding) =>
    rule !== undefined &&
    ([...gates, ...late]
      .find((g) => g.name === gate)
      ?.waivable?.includes(rule) ??
      false)

  /**
   * When every failing finding of an attempt is of a rule its gate lets a person waive, the run
   * waits on one approval per finding, all raised at once. A finding a person waives becomes a note;
   * one refused, or not answered before the approval expires, keeps failing.
   */
  const askWaivers = async (
    attempt: number,
    failing: GateFindings[]
  ): Promise<GateFindings[]> => {
    if (
      !failing.every(({ gate, findings }) =>
        findings.every((finding) => waivable(gate, finding))
      )
    )
      return failing
    const asks = failing.flatMap(({ gate, findings }) =>
      findings.map((finding, i) => ({ gate, finding, i }))
    )
    const settled = await Promise.allSettled(
      asks.map(({ gate, finding, i }) =>
        workflow.approval(
          redact(
            `attempt-${attempt}:waive:${gate}:${i + 1}: ${finding.message.split('\n')[0]!.slice(0, 200)}`
          ),
          {
            ...DEFAULT_WAIVE,
            ...policy?.waive,
            schema: WAIVE_DECISION,
          }
        )
      )
    )
    const waiting = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (waiting) throw waiting.reason
    const kept: GateFindings[] = []
    settled.forEach((result, i) => {
      const { gate, finding } = asks[i]!
      const outcome = result.status === 'fulfilled' ? result.value : undefined
      if (outcome?.status === 'decided' && outcome.data.waive) {
        notes.push({ gate, attempt, finding })
        return
      }
      const held = kept.find((entry) => entry.gate === gate)
      if (held) held.findings.push(finding)
      else kept.push({ gate, findings: [finding] })
    })
    return kept
  }

  /** The agent's question as one approval; the answer, or undefined when it expired unanswered. */
  const askQuestion = async (
    attempt: number,
    question: string | undefined,
    ask: Omit<WorkflowApprovalOptions, 'schema'>
  ): Promise<string | undefined> => {
    const outcome = await workflow.approval(
      `attempt-${attempt}:ask: ${redact((question ?? '').replace(/\s+/g, ' ').trim()).slice(0, 200)}`,
      { ...ask, schema: ANSWER }
    )
    return outcome.status === 'decided' ? outcome.data.answer : undefined
  }

  /** The host's work before the gates of an attempt; its findings go to the agent in place of the gates'. */
  const runBeforeGates = async (attempt: number): Promise<Finding[]> => {
    if (!beforeGates) return []
    const { name } = beforeGates
    try {
      return await record(
        `attempt-${attempt}:before:${name}`,
        { attempt, gate: name },
        () =>
          beforeGates.run({
            worktree,
            base,
            attempt,
            changeId,
            ...(signal ? { signal } : {}),
          }),
        (findings) => (findings.length ? 'fail' : 'ok')
      )
    } catch (error) {
      if (error instanceof HarnessInfraError) throw infraStop(name, error)
      throw error
    }
  }

  /** `beforeGates`, then the check, fixer and read-only stages of one attempt; returns the failing findings. */
  const runGates = async (attempt: number): Promise<GateFindings[]> => {
    const failing: GateFindings[] = []
    const early = await runBeforeGates(attempt)
    if (early.length) return [{ gate: beforeGates!.name, findings: early }]

    const runChecks = async (stage: 'check' | 'recheck') => {
      const found: [PikkuHarnessGate, Finding[]][] = []
      for (const gate of gatesIn('check')) {
        const before = await snapshot(
          `attempt-${attempt}:snapshot:${stage}:${gate.name}`
        )
        const { findings } = await runGate(
          gate,
          attempt,
          before,
          gate.writes,
          stage
        )
        found.push([gate, findings])
      }
      return found
    }
    let checked = await runChecks('check')
    let fixed = false

    for (const gate of gatesIn('fixer')) {
      const before = await snapshot(
        `attempt-${attempt}:snapshot:fixer:${gate.name}`
      )
      const { findings, changed } = await runGate(
        gate,
        attempt,
        before,
        gate.writes
      )
      judge(gate, attempt, findings, failing)
      if (!changed.length) continue
      fixed = true
      try {
        await record(
          `attempt-${attempt}:commit:${gate.name}`,
          { attempt, gate: gate.name },
          () => {
            const fix = {
              gate: gate.name,
              changeId,
              message: `apply ${gate.name} fixes (attempt ${attempt})`,
            }
            const message = commitMessage(fix)
            if (!message.includes(fix.message))
              throw new HarnessInfraError(
                'precondition',
                `commitMessage for gate ${gate.name} must contain the fix's message`
              )
            return commitFixes({
              worktree,
              paths: changed,
              gate: gate.name,
              message,
              gitBinary,
            })
          }
        )
      } catch (error) {
        if (error instanceof HarnessInfraError)
          throw infraStop(gate.name, error)
        throw error
      }
    }

    // A fixer's commit is a tree the checks have not seen: their verdict is the one on the final tree.
    if (fixed) checked = await runChecks('recheck')
    for (const [gate, findings] of checked)
      judge(gate, attempt, findings, failing)

    // The gates that run side by side write nothing, so a write by any of them is caught.
    const parallel = gatesIn('gate')
    const before = await snapshot(`attempt-${attempt}:snapshot:gate`)
    const settled = await Promise.allSettled(
      parallel.map((gate) => runGate(gate, attempt, before, []))
    )
    const stopped = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (stopped) throw stopped.reason
    settled.forEach((result, i) =>
      judge(
        parallel[i]!,
        attempt,
        (result as PromiseFulfilledResult<GateOutcome>).value.findings,
        failing
      )
    )
    return failing
  }

  /**
   * The `afterGates` gates of an attempt every other gate passed (or whose findings a person
   * waived), one at a time in the order listed. Returns what the first failing one found.
   */
  const runLate = async (attempt: number): Promise<GateFindings[]> => {
    const failing: GateFindings[] = []
    for (const gate of late) {
      const before = await snapshot(
        `attempt-${attempt}:snapshot:late:${gate.name}`
      )
      const { findings } = await runGate(gate, attempt, before, [], 'late')
      judge(gate, attempt, findings, failing)
      if (failing.length) break
    }
    return failing
  }

  /**
   * The gate agents of an attempt every gate passed (or whose findings a person
   * waived): a model is the costly judge, and the builder hears the cheap
   * findings first. Returns what they fail.
   */
  const runAgents = async (attempt: number): Promise<GateFindings[]> => {
    const failing: GateFindings[] = []
    for (const agent of agents) {
      const before = await snapshot(
        `attempt-${attempt}:snapshot:agent:${agent.name}`
      )
      if (!before) throw new Error('Gate agents require a Git baseline')
      try {
        const findings = await record(
          `attempt-${attempt}:agent-gate:${agent.name}`,
          { attempt, gate: agent.name },
          async () => {
            const found = await gateAgent!(agent, {
              worktree,
              base,
              attempt,
              changeId,
              runId: run.id,
              input: run.input,
              ...(signal ? { signal } : {}),
            })
            // A gate agent reads; it never writes.
            await guardWrites({
              worktree,
              before: before.tree,
              head: before.head,
              writes: [],
              gate: agent.name,
              gitBinary,
            })
            return found
          },
          (findings) =>
            findings.some((finding) =>
              atOrAbove(finding.severity, agent.failOn)
            )
              ? 'fail'
              : 'ok'
        )
        judge(agent, attempt, findings, failing)
      } catch (error) {
        if (error instanceof HarnessInfraError)
          throw infraStop(agent.name, error)
        throw error
      }
      if (failing.length) break
    }
    return failing
  }

  let previousKey: string | undefined
  let feedback = options.feedback
  /** 1 once a turn was sent back unjudged for uncommitted work; only one turn is ever free. */
  let unjudged = 0
  /** Turns that ended on a question a person answered: they do not count against `tries`. */
  let asked = 0
  for (let attempt = 1; ; attempt++) {
    let outcome: AgentOutcome
    let said: string | undefined
    try {
      ;({ outcome, text: said } = await record(
        `attempt-${attempt}:agent`,
        { attempt },
        () =>
          agent({
            attempt,
            ...(research ? { research } : {}),
            ...(feedback === undefined ? {} : { feedback }),
          }),
        ({ outcome }) =>
          outcome === 'done'
            ? 'ok'
            : outcome === 'needs-answer'
              ? 'needs-answer'
              : 'fail'
      ))
    } catch (error) {
      if (research && signal?.aborted) return abortedResearch(attempt)
      // The agent could not run (a provider limit, no binary): not the builder's doing, so no feedback.
      if (error instanceof HarnessInfraError)
        return {
          status: 'infra',
          attempts: attempt,
          feedbackHistory,
          notes,
          infra: infraStop(AGENT, error).infra,
        }
      throw error
    }
    if (outcome === 'needs-answer' && policy?.ask) {
      const answer = await askQuestion(attempt, said, policy.ask)
      if (answer?.trim()) {
        asked++
        previousKey = undefined
        feedback = `The person answered:\n${redact(answer).slice(0, feedbackMaxChars)}`
        feedbackHistory.push(feedback)
        continue
      }
    }
    if (outcome !== 'done')
      return { status: outcome, attempts: attempt, feedbackHistory, notes }

    // Gates judge commits: work the agent left uncommitted goes back to it instead.
    let failing: GateFindings[]
    let uncommittedOnly = false
    let refusedOutside = false
    try {
      if (isolated) failing = await runGates(attempt)
      else {
        let uncommitted: string[]
        try {
          uncommitted = await record(
            `attempt-${attempt}:${CLEAN_TREE}`,
            { attempt },
            async () =>
              [...(await snapshotTree(worktree, gitBinary)).keys()]
                .filter((path) => !path.startsWith('.pikku/'))
                .sort(),
            (paths) => (paths.length ? 'fail' : 'ok')
          )
        } catch (error) {
          if (error instanceof HarnessInfraError)
            throw infraStop(CLEAN_TREE, error)
          throw error
        }
        uncommittedOnly = uncommitted.length > 0
        const outside = uncommitted.length ? [] : await outsideWrites(attempt)
        refusedOutside = outside.length > 0
        failing = uncommitted.length
          ? [
              {
                gate: CLEAN_TREE,
                findings: uncommitted.map(uncommittedFinding),
              },
            ]
          : outside.length
            ? [{ gate: WRITES, findings: outside }]
            : await runGates(attempt)
      }
    } catch (error) {
      if (error instanceof Stop)
        return {
          status: 'infra',
          attempts: attempt,
          feedbackHistory,
          notes,
          infra: error.infra,
        }
      throw error
    }
    if (failing.length && !refusedOutside)
      failing = await askWaivers(attempt, failing)
    if (!failing.length && (late.length || agents.length)) {
      try {
        failing = await runLate(attempt)
        if (!failing.length) failing = await runAgents(attempt)
      } catch (error) {
        if (error instanceof Stop)
          return {
            status: 'infra',
            attempts: attempt,
            feedbackHistory,
            notes,
            infra: error.infra,
          }
        throw error
      }
    }

    if (!failing.length) {
      if (signal?.aborted)
        return {
          status: 'infra',
          attempts: attempt,
          feedbackHistory,
          notes,
          infra: {
            gate: 'markDone',
            kind: 'aborted',
            message: 'The run was stopped before it was marked done',
          },
        }
      await record('markDone', { attempt }, () =>
        markDone({ runId: run.id, changeId, attempt })
      )
      return { status: 'done', attempts: attempt, feedbackHistory, notes }
    }

    if (uncommittedOnly) unjudged = 1
    const key = failingKey(failing)
    const stop: HarnessStatus | undefined =
      stopOnRepeat && key === previousKey
        ? 'repeated'
        : attempt >= tries + unjudged + asked
          ? 'gave-up'
          : undefined
    if (stop)
      return {
        status: stop,
        attempts: attempt,
        feedbackHistory,
        notes,
        failing,
      }
    previousKey = key
    feedback = formatFeedback(attempt, failing, feedbackMaxChars)
    feedbackHistory.push(feedback)
  }
}
