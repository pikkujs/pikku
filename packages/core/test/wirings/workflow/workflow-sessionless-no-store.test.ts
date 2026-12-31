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
import { MissingSessionError } from '../../../src/errors/errors.js'
import '../../../src/wirings/agent/index.js'
import { invokeStepRpc } from '../../../src/wirings/workflow/workflow-step-invoke.js'
import { rpcService } from '../../../src/wirings/rpc/rpc-runner.js'
import { defineBodyWorkflow } from '../../support/body-workflow.js'

// Importing the agent runtime registers it; `resetPikkuState` clears that.
const agentRpcFactory = pikkuState(null, 'agent', 'rpcFactory')

const logger = { info() {}, warn() {}, error() {}, debug() {} } as any
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let ws: InMemoryWorkflowService
let queueService: InMemoryQueueService
let executions: Record<string, unknown[]>
let readThroughAccessor: Record<string, unknown[]>
let afterStep: Record<string, () => unknown>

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
const defineStep = (name: string, needsSession: boolean, queued = true) => {
  pikkuState(null, 'rpc', 'meta')[name] = name
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    sessionless: !needsSession,
    permissions: [],
    inputSchemaName: null,
    outputSchemaName: null,
    workflowQueued: queued,
  } as never
  pikkuState(null, 'function', 'functions').set(name, {
    func: async (_services: unknown, _data: unknown, wire: any) => {
      executions[name]!.push(wire.session)
      readThroughAccessor[name]!.push(await wire.getSession?.())
      await afterStep[name]?.()
      return name
    },
    ...(needsSession ? {} : { auth: false }),
  } as any)
  executions[name] = []
  readThroughAccessor[name] = []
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
  pikkuState(null, 'agent', 'rpcFactory', agentRpcFactory)
  ws = new InMemoryWorkflowService()
  queueService = new InMemoryQueueService()
  executions = {}
  afterStep = {}
  readThroughAccessor = {}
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
      const store = new InMemorySessionStore()
      await store.set('alice', { userId: 'alice', org: 'acme' })
      useServices({ sessionStore: store })
      defineStep('first', true)
      defineStep('second', true)
      // The session changes while the run is in flight, between its two steps.
      afterStep.first = () =>
        store.set('alice', { userId: 'alice', org: 'new' })
      defineDslFlow('flow', ['first', 'second'], true)

      const run = await settled(await startOwned('flow'))

      assert.equal(run?.status, 'completed', run?.error?.message)
      assert.deepEqual(executions.first![0], { userId: 'alice', org: 'acme' })
      assert.deepEqual(executions.second![0], { userId: 'alice', org: 'new' })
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

      await assert.rejects(
        () => startOwned('graph'),
        (error: Error) =>
          error instanceof MissingSessionError &&
          /require a sessionStore/.test(error.message)
      )
    })
  })
})

describe('an inline run does not inherit the session of whoever started it', () => {
  const startInline = async (name: string, startedWith: object) => {
    const services = {
      logger,
      workflowService: ws,
    } as any
    const rpc = rpcService.getContextRPCService(
      { ...services, ...(setServices as any) },
      {
        session: startedWith,
        getSession: () => startedWith,
        setSession: () => {},
        clearSession: () => {},
      } as any
    )
    return (
      await ws.startWorkflow(
        name,
        {},
        { type: 'test', pikkuUserId: 'alice' } as any,
        rpc as any,
        { inline: true }
      )
    ).runId
  }
  let setServices: Record<string, unknown> = {}

  test('with no store, a step that needs a session is refused although the starter had one', async () => {
    setServices = {}
    setSingletonServices({ logger, workflowService: ws } as any)
    defineStep('secured', true, false)
    defineDslFlow('flow', ['secured'], false)

    await assert.rejects(
      () => startInline('flow', { userId: 'alice', org: 'starter' }),
      MissingSessionError
    )

    assert.equal(executions.secured!.length, 0, 'the step body never ran')
  })

  test('with a store, the step sees the store session, not the starter one', async () => {
    const store = new InMemorySessionStore()
    await store.set('alice', { userId: 'alice', org: 'stored' })
    setServices = { sessionStore: store }
    setSingletonServices({
      logger,
      workflowService: ws,
      sessionStore: store,
    } as any)
    defineStep('secured', true, false)
    defineDslFlow('flow', ['secured'], true)

    const run = await ws.getRun(
      await startInline('flow', { userId: 'alice', org: 'starter' })
    )

    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(executions.secured![0], { userId: 'alice', org: 'stored' })
    assert.deepEqual(readThroughAccessor.secured![0], {
      userId: 'alice',
      org: 'stored',
    })
  })

  test('with no store, a sessionless step reads no session through getSession', async () => {
    setServices = {}
    setSingletonServices({ logger, workflowService: ws } as any)
    defineStep('open', false, false)
    defineDslFlow('flow', ['open'], false)

    const run = await ws.getRun(
      await startInline('flow', { userId: 'alice', org: 'starter' })
    )

    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.equal(executions.open![0], undefined)
    assert.equal(readThroughAccessor.open![0], undefined)
  })

  test('with a store, a sessionless step reads the store session through getSession', async () => {
    const store = new InMemorySessionStore()
    await store.set('alice', { userId: 'alice', org: 'stored' })
    setServices = { sessionStore: store }
    setSingletonServices({
      logger,
      workflowService: ws,
      sessionStore: store,
    } as any)
    defineStep('open', false, false)
    defineDslFlow('flow', ['open'], false)

    const run = await ws.getRun(
      await startInline('flow', { userId: 'alice', org: 'starter' })
    )

    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(readThroughAccessor.open![0], {
      userId: 'alice',
      org: 'stored',
    })
  })
})

describe('the session accessors of an owned step', () => {
  test('getSession gives the refreshed live scopes, and no accessor is the starter one', async () => {
    const store = new InMemorySessionStore()
    await store.set('alice', {
      userId: 'alice',
      scopes: ['revoked'],
      scopesResolvedAt: 1,
    } as any)
    const services = {
      logger,
      workflowService: ws,
      sessionStore: store,
      scopeService: { resolveScopes: async () => ['current'] },
    } as any
    setSingletonServices(services)
    defineStep('live', true, false)
    ;(pikkuState(null, 'function', 'meta')['live'] as any).liveScopes = true
    let read: any
    let accessors: unknown[] = []
    pikkuState(null, 'function', 'functions').set('live', {
      func: async (_services: unknown, _data: unknown, wire: any) => {
        // Destructured, as step functions usually take it.
        const { getSession } = wire
        read = await getSession()
        accessors = [
          wire.setSession,
          wire.setInitialSession,
          wire.clearSession,
          wire.hasSessionChanged,
        ]
      },
    } as any)
    const runId = await ws.createRun('flow', {}, true, 'hash', {
      type: 'test',
      pikkuUserId: 'alice',
    } as any)
    await ws.insertStepState(runId, 'live', 'live', {})
    const starter = () => ({ userId: 'bob' })
    const rpc = rpcService.getContextRPCService(services, {
      session: starter(),
      getSession: starter,
      setSession: starter,
      setInitialSession: starter,
      clearSession: starter,
      hasSessionChanged: starter,
    } as any)

    await invokeStepRpc(
      ws,
      runId,
      'live',
      await ws.getStepState(runId, 'live'),
      'live',
      {},
      rpc as any
    )

    assert.equal(read.userId, 'alice')
    assert.deepEqual(read.scopes, ['current'])
    assert.deepEqual(accessors, [undefined, undefined, undefined, undefined])
  })
})

describe('a remote step of a service-account run', () => {
  test('is sent the service-account session, which is never in the store', async () => {
    const sent: unknown[][] = []
    const identity = {
      userId: 'svc-user',
      name: 'svc',
      schedules: ['nightly'],
      roles: ['runner'],
      scopes: ['jobs:run'],
    }
    pikkuState(null, 'scheduler', 'meta')['nightly'] = {
      serviceAccount: 'svc',
      serviceAccountRoles: ['runner'],
    } as never
    const services = {
      logger,
      workflowService: ws,
      sessionStore: new InMemorySessionStore(),
      auth: async () => ({ resolveServiceAccount: async () => identity }),
      deploymentService: {
        invoke: async (...args: unknown[]) => {
          sent.push(args)
          return 'remote'
        },
      },
    } as any
    setSingletonServices(services)
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'scheduler',
      id: 'nightly',
      pikkuUserId: 'svc-user',
    } as any)
    await ws.insertStepState(runId, 'far', 'farAway', {})
    const rpc = rpcService.getContextRPCService(services, {} as any)

    await invokeStepRpc(
      ws,
      runId,
      'far',
      await ws.getStepState(runId, 'far'),
      'farAway',
      {},
      rpc as any
    )

    assert.equal(sent.length, 1)
    assert.match(JSON.stringify(sent[0]), /"serviceAccount":"svc"/)
  })
})

describe('an agent step of an owned run acts as the run owner', () => {
  const runAgentStep = async (
    ownerSession: Record<string, unknown> | undefined,
    withStore = true
  ) => {
    const threadOwners: string[] = []
    const keys: string[] = []
    const store = new InMemorySessionStore()
    if (ownerSession) await store.set('alice', ownerSession as any)
    const agentRunner = {
      run: async () => ({
        text: 'ok',
        toolCalls: [],
        toolResults: [],
        usage: { inputTokens: 0, outputTokens: 0 },
        finishReason: 'stop',
      }),
      withApiKey: (key: string) => {
        keys.push(key)
        return agentRunner
      },
    }
    const services = {
      logger,
      workflowService: ws,
      ...(withStore ? { sessionStore: store } : {}),
      credentialService: {
        getAll: async (userId: string) => ({
          AI_API_KEY: { apiKey: `key-of-${userId}` },
        }),
        get: async () => null,
      },
      agentRunner,
      agentStorage: {
        getThread: async () => {
          throw new Error('no thread')
        },
        createThread: async (
          resourceId: string,
          options: { threadId: string }
        ) => {
          threadOwners.push(resourceId)
          return { id: options.threadId, resourceId }
        },
        getMessages: async () => [],
        saveMessages: async () => {},
        getWorkingMemory: async () => null,
        saveWorkingMemory: async () => {},
      },
      agentRunState: {
        createRun: async () => 'agent-run',
        updateRun: async () => {},
      },
    } as any
    setSingletonServices(services)
    const agent = {
      name: 'helper',
      description: 'test agent',
      instructions: 'help',
      model: 'test/test-model',
    }
    pikkuState(null, 'agent', 'agentsMeta')['helper'] = {
      ...agent,
      inputSchema: null,
      outputSchema: null,
      workingMemorySchema: null,
    } as any
    pikkuState(null, 'agent', 'agents').set('helper', agent as any)

    const runId = await ws.createRun('flow', {}, true, 'hash', {
      type: 'test',
      pikkuUserId: 'alice',
    } as any)
    await ws.insertStepState(runId, 'ask', 'helper', {})
    // The starter is someone else, with a session and a key of their own.
    const starter = { userId: 'bob' }
    const starterRpc = rpcService.getContextRPCService(
      services,
      {
        session: starter,
        pikkuUserId: 'bob',
        getCredential: async () => ({ apiKey: 'key-of-bob' }),
      } as any,
      {
        sessionService: {
          get: () => starter,
          setInitial() {},
          sessionChanged: false,
        } as any,
      }
    )
    const result = invokeStepRpc(
      ws,
      runId,
      'ask',
      await ws.getStepState(runId, 'ask'),
      'helper',
      { message: 'hi', threadId: 't1', resourceId: 'chat' },
      starterRpc as any
    )
    return { result, threadOwners, keys }
  }

  test('with a store, it has the session, threads and credentials of the owner', async () => {
    const { result, threadOwners, keys } = await runAgentStep({
      userId: 'alice',
    })

    assert.equal(await result, 'ok')
    assert.deepEqual(threadOwners, ['alice:chat'])
    assert.deepEqual([...new Set(keys)], ['key-of-alice'])
  })

  test('with no store, or no stored session, it is refused although the starter had a session', async () => {
    for (const withStore of [false, true]) {
      const { result, threadOwners } = await runAgentStep(undefined, withStore)

      await assert.rejects(result, MissingSessionError)
      assert.deepEqual(threadOwners, [])
    }
  })
})
