import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pikkuState,
  resetPikkuState,
  setSingletonServices,
} from '../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { InMemoryQueueService } from '../../../src/wirings/queue/in-memory-queue-service.js'
import { InMemorySessionStore } from '../../../src/services/in-memory-session-store.js'
import { defineBodyWorkflow } from '../../support/body-workflow.js'

const logger = { info() {}, warn() {}, error() {}, debug() {} } as any
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let ws: InMemoryWorkflowService
let queueService: InMemoryQueueService
let executions: Record<string, unknown[]>

const useServices = (extra: Record<string, unknown> = {}) => {
  setSingletonServices({
    logger,
    workflowService: ws,
    queueService,
    ...extra,
  } as any)
  ws.wireQueueWorkers()
}

/** A step function the real function runner executes, so it judges `auth` itself. */
const defineStep = (name: string, needsSession: boolean) => {
  pikkuState(null, 'rpc', 'meta')[name] = name
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    sessionless: !needsSession,
    permissions: [],
    inputSchemaName: null,
    outputSchemaName: null,
    workflowQueued: true,
  } as never
  pikkuState(null, 'function', 'functions').set(name, {
    func: async (_services: unknown, _data: unknown, wire: any) => {
      executions[name]!.push(wire.session)
      return name
    },
    ...(needsSession ? {} : { auth: false }),
  } as any)
  executions[name] = []
}

const defineDslFlow = (name: string, steps: string[], auth?: boolean) =>
  defineBodyWorkflow(
    name,
    async (workflow: any) => {
      for (const step of steps)
        await workflow.do(step, step, {}, { retries: 0 })
      return 'done'
    },
    { meta: { graphHash: 'hash', expose: true, auth } }
  )

const defineGraphFlow = (name: string, steps: string[], auth?: boolean) => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'graph',
    graphHash: 'hash',
    expose: true,
    auth,
    entryNodeIds: [steps[0]],
    nodes: Object.fromEntries(
      steps.map((step, i) => [
        step,
        {
          nodeId: step,
          rpcName: step,
          retries: 0,
          next: steps[i + 1],
        },
      ])
    ),
  } as never
}

const settled = async (runId: string) => {
  let run = await ws.getRun(runId)
  for (
    let i = 0;
    i < 100 && !['completed', 'failed'].includes(run?.status ?? '');
    i++
  ) {
    await sleep(20)
    run = await ws.getRun(runId)
  }
  return run
}

const startOwned = async (name: string) =>
  (
    await ws.startWorkflow(
      name,
      {},
      { type: 'test', pikkuUserId: 'alice' } as any,
      {} as any
    )
  ).runId

const orchestratorJobs = async () =>
  (await queueService.inspect('pikku-workflow-orchestrator')).recent

beforeEach(() => {
  resetPikkuState()
  ws = new InMemoryWorkflowService()
  queueService = new InMemoryQueueService()
  executions = {}
})

// https://github.com/pikkujs/pikku/issues/2841
describe('a workflow needs a session store only when its work needs a session', () => {
  describe('DSL workflow', () => {
    test('auth: false with sessionless steps and an owner completes without a store', async () => {
      useServices()
      defineStep('stepA', false)
      defineStep('stepB', false)
      defineDslFlow('flow', ['stepA', 'stepB'], false)

      const run = await settled(await startOwned('flow'))

      assert.equal(run?.status, 'completed', run?.error?.message)
      assert.equal(executions.stepA!.length, 1)
      assert.equal(executions.stepB!.length, 1)
      assert.equal(executions.stepA![0], undefined)
      for (const job of await orchestratorJobs()) {
        assert.equal(job.status, 'completed')
      }
    })

    test('a sessionless step needs no store even when the workflow needs a session', async () => {
      useServices()
      defineStep('stepA', false)
      defineDslFlow('flow', ['stepA'])

      const run = await settled(await startOwned('flow'))

      // The workflow function itself needs a session, so it is the one refused.
      assert.equal(run?.status, 'failed')
      assert.match(run?.error?.message ?? '', /require a sessionStore/)
      assert.equal(executions.stepA!.length, 0)
    })

    test('a step that needs a session fails closed, and the run is settled and discarded', async () => {
      useServices()
      defineStep('stepA', false)
      defineStep('secured', true)
      defineDslFlow('flow', ['stepA', 'secured'], false)

      const run = await settled(await startOwned('flow'))

      assert.equal(run?.status, 'failed')
      assert.match(run?.error?.message ?? '', /Authentication required/)
      assert.equal(executions.stepA!.length, 1)
      assert.equal(executions.secured!.length, 0, 'the step body never ran')

      await sleep(100)
      const jobs = await orchestratorJobs()
      assert.ok(jobs.length > 0)
      for (const job of jobs) {
        assert.equal(job.status, 'completed', 'a settled run is not retried')
        assert.equal(job.attemptsMade, 1)
      }
    })

    test('with a store, a step that needs a session reloads it on every execution', async () => {
      const real = new InMemorySessionStore()
      await real.set('alice', { userId: 'alice', org: 'acme' })
      let reads = 0
      const sessionStore = {
        get: async (id: string) => {
          reads += 1
          return real.get(id)
        },
      }
      useServices({ sessionStore })
      defineStep('first', true)
      defineStep('second', true)
      defineDslFlow('flow', ['first', 'second'], true)

      const run = await settled(await startOwned('flow'))

      assert.equal(run?.status, 'completed', run?.error?.message)
      assert.deepEqual(executions.first![0], { userId: 'alice', org: 'acme' })
      assert.deepEqual(executions.second![0], { userId: 'alice', org: 'acme' })
      // Each step execution made its own read; a step is not handed a session
      // the pass loaded.
      const readsBefore = reads

      await real.set('alice', { userId: 'alice', org: 'other' })
      const again = await settled(await startOwned('flow'))
      assert.equal(again?.status, 'completed', again?.error?.message)
      assert.deepEqual(executions.first![1], { userId: 'alice', org: 'other' })
      assert.deepEqual(executions.second![1], { userId: 'alice', org: 'other' })
      assert.ok(
        reads - readsBefore >= 2,
        `expected a read per execution, saw ${reads - readsBefore}`
      )
    })

    test('with a store that lost the session, a step that needs one is refused', async () => {
      useServices({ sessionStore: { get: async () => undefined } })
      defineStep('secured', true)
      defineDslFlow('flow', ['secured'], false)

      const run = await settled(await startOwned('flow'))

      assert.equal(run?.status, 'failed')
      assert.match(run?.error?.message ?? '', /Authentication required/)
      assert.equal(executions.secured!.length, 0)
    })
  })

  describe('graph workflow', () => {
    test('auth: false with sessionless nodes and an owner completes without a store', async () => {
      useServices()
      defineStep('stepA', false)
      defineStep('stepB', false)
      defineGraphFlow('graph', ['stepA', 'stepB'], false)

      const run = await settled(await startOwned('graph'))

      assert.equal(run?.status, 'completed', run?.error?.message)
      assert.equal(executions.stepA!.length, 1)
      assert.equal(executions.stepB!.length, 1)
    })

    test('a node that needs a session fails closed, and the run is settled and discarded', async () => {
      useServices()
      defineStep('secured', true)
      defineGraphFlow('graph', ['secured'], false)

      const run = await settled(await startOwned('graph'))

      assert.equal(run?.status, 'failed')
      assert.match(run?.error?.message ?? '', /secured/)
      assert.equal(executions.secured!.length, 0)

      await sleep(100)
      for (const job of await orchestratorJobs()) {
        assert.equal(job.status, 'completed')
        assert.equal(job.attemptsMade, 1)
      }
    })

    test('a graph that needs a session is refused without a store', async () => {
      useServices()
      defineStep('stepA', false)
      defineGraphFlow('graph', ['stepA'])

      const run = await settled(await startOwned('graph').catch(() => ''))

      assert.notEqual(run?.status, 'completed')
      assert.equal(executions.stepA!.length, 0)
    })
  })
})
