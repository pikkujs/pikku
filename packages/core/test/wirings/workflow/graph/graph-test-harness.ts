/**
 * Shared helpers for graph tests. They drive a graph only through the public
 * workflow entry points (`startWorkflow`, `orchestrateWorkflow`,
 * `executeWorkflowStep`, `getRun`, `getRunSteps`), so the same tests hold
 * whichever engine sits behind them.
 */

import { after, beforeEach, describe } from 'node:test'
import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState } from '../../../../src/pikku-state.js'
import {
  setGraphEngine,
  type GraphEngine,
} from '../../../../src/wirings/workflow/graph/graph-engine.js'
import type { WorkflowRunWire } from '../../../../src/wirings/workflow/workflow.types.js'

export const silentLogger = {
  error() {},
  info() {},
  warn() {},
  debug() {},
}

export interface QueuedJob {
  queueName: string
  data: any
}

export type RpcImpl = (rpcName: string, data: any, wire?: any) => Promise<any>

export interface QueuedHarness {
  ws: InMemoryWorkflowService
  rpc: any
  jobs: QueuedJob[]
  onEnqueue: (fn: (job: QueuedJob) => void | Promise<void>) => void
  /** Run queued jobs (orchestrator passes and steps) until the queue is empty. */
  drain: (max?: number) => Promise<void>
  /** Run the oldest queued job; false when the queue is empty. */
  runNext: () => Promise<boolean>
  /** Start a run without `inline`, so it goes out to the queue, and let its first orchestrator pass queue the entry nodes. */
  start: (
    name: string,
    input?: any,
    options?: { startNode?: string; wire?: WorkflowRunWire }
  ) => Promise<{ runId: string }>
}

export const isOrchestratorJob = (queueName: string) =>
  queueName.includes('orchestrator')

/** An in-memory service backed by a queue the test drains by hand. */
export function queuedHarness(rpcImpl: RpcImpl): QueuedHarness {
  const jobs: QueuedJob[] = []
  let enqueueHook: ((job: QueuedJob) => void | Promise<void>) | undefined

  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
    queueService: {
      add: async (queueName: string, data: any) => {
        const job = { queueName, data }
        jobs.push(job)
        await enqueueHook?.(job)
        return 'job-1'
      },
    },
  } as any)

  const ws = new InMemoryWorkflowService()
  const rpc = { rpcWithWire: rpcImpl } as any

  const runNext = async () => {
    const job = jobs.shift()
    if (!job) return false
    if (isOrchestratorJob(job.queueName)) {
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
    return true
  }

  const drain = async (max = 200) => {
    let processed = 0
    while (jobs.length) {
      if (++processed > max) {
        throw new Error('the queue never settled — the fan-out is looping')
      }
      await runNext()
    }
  }

  return {
    ws,
    rpc,
    jobs,
    onEnqueue: (fn) => {
      enqueueHook = fn
    },
    drain,
    runNext,
    start: async (name, input = {}, options) => {
      const started = await ws.startWorkflow(
        name,
        input,
        options?.wire ?? { type: 'test' },
        rpc,
        { inline: false, startNode: options?.startNode }
      )
      // Whichever engine runs the graph, its entry nodes are queued by now.
      const orchestrators = jobs.filter((job) =>
        isOrchestratorJob(job.queueName)
      )
      for (const job of orchestrators) {
        jobs.splice(jobs.indexOf(job), 1)
        await ws.orchestrateWorkflow(job.data.runId, rpc)
      }
      return started
    },
  }
}

/** Start a graph run inline through the public entry point. */
export function startInline(
  ws: InMemoryWorkflowService,
  name: string,
  input: any,
  rpc: any,
  options?: { startNode?: string; wire?: WorkflowRunWire }
): Promise<{ runId: string }> {
  return ws.startWorkflow(name, input, options?.wire ?? { type: 'test' }, rpc, {
    inline: true,
    startNode: options?.startNode,
  })
}

/** Register a graph's runtime meta; returns a function that removes it. */
export function seedGraphMeta(
  name: string,
  nodes: Record<string, any>,
  entry: string[],
  extra: Record<string, unknown> = {}
) {
  const metaState = pikkuState(null, 'workflows', 'meta')
  metaState[name] = {
    name,
    pikkuFuncId: name,
    source: 'graph',
    auth: false,
    entryNodeIds: entry,
    graphHash: `${name}-hash`,
    nodes,
    ...extra,
  } as any
  return () => {
    delete metaState[name]
  }
}

export const GRAPH_ENGINES: readonly GraphEngine[] = ['runner', 'walker']

/** Runs a suite once per graph engine, so one set of tests holds both to the same behaviour. */
export function onEachEngine(
  name: string,
  body: (engine: GraphEngine) => void
): void {
  for (const engine of GRAPH_ENGINES) {
    describe(`${name} [${engine}]`, () => {
      beforeEach(() => setGraphEngine(engine))
      after(() => setGraphEngine('runner'))
      body(engine)
    })
  }
}
