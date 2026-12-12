/**
 * Runs a graph fixture through the public workflow entry points on a chosen
 * engine, inline or queued, and reduces the run to a snapshot two runs can be
 * compared by. It takes the engine's modules as a kit, so the same code runs
 * against the sources in a core test and against the built package in a
 * verifier.
 */

import type { FakeRpc, GraphFixture } from './graph-fixtures.js'

export type ParityEngine = 'runner' | 'walker'
export type ParityMode = 'inline' | 'queued'

export interface ParityKit {
  InMemoryWorkflowService: new () => any
  pikkuState: (...args: any[]) => any
  setGraphEngine: (engine: ParityEngine) => void
  notFound: (rpcName: string) => Error
}

export interface StepSnapshot {
  status: string
  fromStepName: string | null
  input: unknown
  result: unknown
  branchTaken: string | null
  attempts: number
  compensating: boolean
}

export interface RunSnapshot {
  startError: string | null
  run: {
    status: string | null
    output: unknown
    errorCode: string | null
  }
  steps: Record<string, StepSnapshot>
  state: Record<string, unknown>
  compensation: string[]
  /** The RPCs the fake handlers saw, in order, as `name` or `name:compensate`. */
  calls: string[]
}

interface Job {
  queueName: string
  data: any
  attempts: number
  attempt: number
}

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

const plain = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value))

const isOrchestrator = (job: Job) => job.queueName.includes('orchestrator')

/** What a run makes of the engine switch: where it flips and how far the run got. */
export interface ParityOptions {
  engine: ParityEngine
  mode: ParityMode
  /** Queued only: run this many jobs on `engine`, then finish on `then`. */
  switchAfter?: { jobs: number; then: ParityEngine }
}

export interface ParityRun {
  snapshot: RunSnapshot
  /** How many jobs the queued run took after its start. */
  jobsRun: number
}

const MAX_JOBS = 500

export async function runFixture(
  kit: ParityKit,
  fixture: GraphFixture,
  options: ParityOptions
): Promise<ParityRun> {
  const { pikkuState } = kit
  const name = `parity:${fixture.name}`
  const metaState = pikkuState(null, 'workflows', 'meta')
  const functionMeta = pikkuState(null, 'function', 'meta')
  const rpcMeta = pikkuState(null, 'rpc', 'meta')
  const agentsMeta = pikkuState(null, 'agent', 'agentsMeta')
  const touched: Array<() => void> = []

  metaState[name] = {
    name,
    pikkuFuncId: name,
    source: 'graph',
    auth: false,
    entryNodeIds: fixture.entry,
    graphHash: `${name}-hash`,
    nodes: fixture.nodes,
  }
  touched.push(() => delete metaState[name])
  for (const rpcName of fixture.compensating ?? []) {
    rpcMeta[rpcName] = rpcName
    functionMeta[rpcName] = {
      name: rpcName,
      pikkuFuncId: rpcName,
      sessionless: true,
      permissions: [],
      compensate: true,
    }
    touched.push(() => {
      delete rpcMeta[rpcName]
      delete functionMeta[rpcName]
    })
  }
  for (const agentName of Object.keys(fixture.agents ?? {})) {
    agentsMeta[agentName] = { name: agentName }
    touched.push(() => delete agentsMeta[agentName])
  }

  const jobs: Job[] = []
  const calls: string[] = []
  const attempts: Record<string, number> = {}
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
    ...(options.mode === 'queued'
      ? {
          queueService: {
            add: async (queueName: string, data: any, jobOptions?: any) => {
              jobs.push({
                queueName,
                data,
                attempts: jobOptions?.attempts ?? 1,
                attempt: 1,
              })
              return 'job-1'
            },
          },
        }
      : {}),
  })

  const fakes: Record<string, FakeRpc> = fixture.rpcs
  const rpc: any = {
    rpcWithWire: async (rpcName: string, data: any, wire: any) => {
      const compensating = rpcName.endsWith(':compensate')
      calls.push(rpcName)
      if (compensating) return undefined
      const handler = fakes[rpcName]
      if (!handler) throw new Error(`the fixture has no RPC '${rpcName}'`)
      attempts[rpcName] = (attempts[rpcName] ?? 0) + 1
      return handler(data, wire, {
        attempt: attempts[rpcName]!,
        notFound: kit.notFound,
      })
    },
    agent: {
      run: async (agentName: string, data: any) => {
        calls.push(agentName)
        const reply = fixture.agents?.[agentName]
        if (!reply) throw new Error(`the fixture has no agent '${agentName}'`)
        return { result: reply(data) }
      },
    },
  }

  const ws = new kit.InMemoryWorkflowService()
  kit.setGraphEngine(options.engine)
  let runId: string | undefined
  let startError: string | null = null
  let jobsRun = 0
  try {
    try {
      const started = await ws.startWorkflow(
        name,
        fixture.input ?? {},
        { type: 'test' },
        rpc,
        { inline: options.mode === 'inline', startNode: fixture.startNode }
      )
      runId = started.runId
    } catch (error) {
      startError = (error as Error).message
    }

    if (runId && options.mode === 'queued') {
      const runNext = async () => {
        const job = jobs.shift()!
        try {
          if (isOrchestrator(job)) {
            await ws.orchestrateWorkflow(job.data.runId, rpc)
          } else {
            await ws.executeWorkflowStep(
              job.data.runId,
              job.data.stepName,
              job.data.rpcName,
              job.data.data,
              rpc
            )
          }
        } catch {
          job.attempt += 1
          if (job.attempt <= job.attempts) jobs.push(job)
        }
      }
      // The first orchestrator pass of an engine that starts through one.
      for (const job of jobs.filter(isOrchestrator)) {
        jobs.splice(jobs.indexOf(job), 1)
        try {
          await ws.orchestrateWorkflow(job.data.runId, rpc)
        } catch {
          // an async pause ends the pass, not the drain
        }
      }
      while (jobs.length) {
        if (jobsRun >= MAX_JOBS) throw new Error('the queue never settled')
        if (options.switchAfter && jobsRun === options.switchAfter.jobs) {
          kit.setGraphEngine(options.switchAfter.then)
        }
        await runNext()
        jobsRun++
      }
    }

    const snapshot = await snapshotOf(ws, runId, startError, calls)
    return { snapshot, jobsRun }
  } finally {
    kit.setGraphEngine('runner')
    while (touched.length) touched.pop()!()
  }
}

const INTERNAL_STATE = /^(__graph:|recoveringFrom:)/

async function snapshotOf(
  ws: any,
  runId: string | undefined,
  startError: string | null,
  calls: string[]
): Promise<RunSnapshot> {
  if (!runId) {
    return {
      startError,
      run: { status: null, output: null, errorCode: null },
      steps: {},
      state: {},
      compensation: [],
      calls,
    }
  }
  const run = await ws.getRun(runId)
  const rows: any[] = await ws.getRunSteps(runId)
  const { branchKeys } = await ws.getCompletedGraphState(runId)
  const steps: Record<string, StepSnapshot> = {}
  for (const row of [...rows].sort((a, b) =>
    a.stepName.localeCompare(b.stepName)
  )) {
    steps[row.stepName] = {
      status: row.status,
      fromStepName: row.fromStepName ?? null,
      input: plain(row.data),
      result: plain(row.result),
      branchTaken: branchKeys[row.stepName] ?? null,
      attempts: row.attemptCount,
      compensating: !!row.compensating,
    }
  }
  const state = Object.fromEntries(
    Object.entries(await ws.getRunState(runId)).filter(
      ([key]) => !INTERNAL_STATE.test(key)
    )
  )
  return {
    startError,
    run: {
      status: run?.status ?? null,
      output: plain(run?.output),
      errorCode: run?.error?.code ?? null,
    },
    steps,
    state: plain(state) as Record<string, unknown>,
    compensation: rows
      .filter((row) => row.compensating)
      .map((row) => `${row.stepName}:${row.status}`)
      .sort(),
    calls: [...calls].sort(),
  }
}

/** The leaves of a snapshot, keyed by their dotted path, so two can be compared field by field. */
export const flatten = (value: unknown, prefix = ''): Map<string, unknown> => {
  const out = new Map<string, unknown>()
  const walk = (current: unknown, path: string) => {
    if (
      current !== null &&
      typeof current === 'object' &&
      !(Array.isArray(current) && current.every((v) => typeof v === 'string'))
    ) {
      const entries = Object.entries(current as object)
      if (entries.length === 0) out.set(path, Array.isArray(current) ? [] : {})
      for (const [key, child] of entries) {
        walk(child, path ? `${path}.${key}` : key)
      }
      return
    }
    out.set(path, current)
  }
  walk(value, prefix)
  return out
}

export interface Difference {
  path: string
  left: unknown
  right: unknown
}

export const differences = (
  left: RunSnapshot,
  right: RunSnapshot
): Difference[] => {
  const a = flatten(left)
  const b = flatten(right)
  const paths = new Set([...a.keys(), ...b.keys()])
  const found: Difference[] = []
  for (const path of [...paths].sort()) {
    if (JSON.stringify(a.get(path)) !== JSON.stringify(b.get(path))) {
      found.push({ path, left: a.get(path), right: b.get(path) })
    }
  }
  return found
}

/**
 * A difference the owner approved between the two engines. `paths` matches the
 * snapshot paths that may differ for the named graph.
 */
export interface AllowedDifference {
  graph: string
  paths: RegExp
  mode?: ParityMode
  reason: string
}

export const OWNER_APPROVED_DIFFERENCES: AllowedDifference[] = [
  {
    graph: 'joinOnAnUntakenBranch',
    paths: /^run\.(status|errorCode)$/,
    reason:
      'a join that waits on an untaken branch fails the run with GRAPH_NODE_BLOCKED; the runner leaves it running',
  },
  {
    graph: 'forEachItemRecoveredWithNext',
    paths: /^run\.(status|errorCode)$/,
    reason:
      'a fanned node with a recovered item and a next can never complete, so the run fails with GRAPH_NODE_BLOCKED; the runner silently skips the next node',
  },
  {
    graph: 'retriesLeftToTheEngine',
    mode: 'inline',
    paths: /.*/,
    reason:
      'a node that declares no retries gets the engine default of 5; the inline runner runs it once',
  },
  {
    graph: 'startNodeIsScoped',
    mode: 'queued',
    paths: /^(calls|steps\.(first|afterFirst)\.)/,
    reason:
      'a queued run stays scoped to its startNode; the runner dropped the scope after the first pass',
  },
]

export const unexplained = (
  graph: string,
  mode: ParityMode,
  found: Difference[],
  allowed: AllowedDifference[]
): Difference[] =>
  found.filter(
    (difference) =>
      !allowed.some(
        (entry) =>
          entry.graph === graph &&
          (!entry.mode || entry.mode === mode) &&
          entry.paths.test(difference.path)
      )
  )
