import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { addFunction } from '../../../src/function/function-runner.js'
import { addGlobalMiddleware } from '../../../src/middleware-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import { ContextAwareRPCService } from '../../../src/wirings/rpc/rpc-runner.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'

const B = '@addon/b'
const C = '@addon/c'
const logger = { info() {}, warn() {}, error() {}, debug() {} }

describe("an addon's function in a workflow", () => {
  const define = (
    packageName: string | null,
    name: string,
    func: (services: unknown, data: any, wire: any) => unknown
  ) => {
    pikkuState(packageName, 'function', 'meta')[name] = {
      pikkuFuncId: name,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as never
    pikkuState(packageName, 'rpc', 'meta')[name] = name as never
    addFunction(name, { auth: false, func } as never, packageName)
  }
  /** A workflow of one step, which calls `step`. */
  const graph = (packageName: string | null, name: string, step: string) => {
    pikkuState(packageName, 'workflows', 'meta')[name] = {
      name,
      pikkuFuncId: name,
      source: 'graph',
      auth: false,
      graphHash: `${name}-hash`,
      entryNodeIds: ['step'],
      nodes: { step: { nodeId: 'step', rpcName: step, retries: 0 } },
    } as never
  }
  const start = async (workflow: string) => {
    const ws = new InMemoryWorkflowService()
    const services = pikkuState(null, 'package', 'singletonServices')!
    let id = ''
    await ws
      .startWorkflow(
        workflow,
        {},
        { type: 'test' } as never,
        new ContextAwareRPCService(
          services as never,
          {},
          { requiresAuth: false }
        ) as never,
        { inline: true, onRunCreated: (runId: string) => (id = runId) } as never
      )
      .catch((error) => {
        if (!id) throw error
      })
    const run = (await ws.getRun(id))!
    assert.equal(run.error?.message, undefined)
    return (await ws.getRunSteps(id)).map(({ rpcName }) => rpcName)
  }
  const attempt = async (call: () => Promise<unknown>) => {
    try {
      return await call()
    } catch (error: any) {
      return error.constructor.name
    }
  }
  const names = ['secret', 'own', 'b:own', 'c:own', 'other:own']
  let answers: Record<string, unknown>
  const wire = (config: object = {}) =>
    wireAddon({ name: 'b', package: B, uses: { c: 'other' }, ...config })

  beforeEach(() => {
    resetPikkuState()
    answers = {}
    pikkuState(null, 'package', 'singletonServices', {
      config: {},
      logger,
      workflowService: new InMemoryWorkflowService(),
    } as never)
    wire()
    wireAddon({ name: 'other', package: C })
    for (const name of [B, C])
      pikkuState(name, 'package', 'factories', {
        createSingletonServices: async (_config: unknown, app: any) => ({
          logger,
          workflowService: app?.workflowService,
        }),
      } as never)
    define(null, 'secret', () => 'SECRET')
    define(B, 'own', () => 'OWN')
    define(C, 'own', () => 'OTHER')
    define(B, 'step', async (_s, _d, { workflow }) => {
      for (const name of names)
        answers[name] = await attempt(() =>
          workflow.do(`do ${name}`, name, {}, { retries: 0 })
        )
      answers.waitFor = await attempt(() =>
        workflow.waitFor('wait', {
          check: 'secret',
          every: '1ms',
          timeout: '1ms',
          until: () => true,
        })
      )
    })
    graph(null, 'main', 'b:step')
  })

  const refused = 'AddonStepNotGrantedError'

  test('runs only its own functions and those of the addons it uses', async () => {
    const steps = await start('main')
    assert.deepEqual(answers, {
      secret: refused,
      own: 'OWN',
      'b:own': 'OWN',
      'c:own': 'OTHER',
      'other:own': refused,
      waitFor: refused,
    })
    assert.deepEqual(steps, ['b:step', 'b:own', 'b:own', 'other:own'])
  })

  test('runs what the app lends it', async () => {
    wire({ functionGrants: ['secret', 'other:own'] })
    await start('main')
    assert.equal(answers.secret, 'SECRET')
    assert.equal(answers['other:own'], 'OTHER')
    assert.equal((answers.waitFor as any).result, 'SECRET')
  })

  test('does not reach the app from a workflow of its own either', async () => {
    graph(B, 'inner', 'b:step')
    await start('b:inner')
    assert.equal(answers.secret, refused)
    assert.equal(answers.own, 'OWN')
  })

  test('reads the run, can leave a milestone and keeps what pauses it', async () => {
    define(B, 'step', async (_s, _d, { workflow }) => {
      await workflow.milestone('reached')
      answers = {
        name: workflow.name,
        sameRun: (await workflow.getRun()).id === workflow.runId,
        pauses: ['sleep', 'suspend', 'approval'].every(
          (method) => typeof workflow[method] === 'function'
        ),
      }
    })
    await start('main')
    assert.deepEqual(answers, { name: 'main', sameRun: true, pauses: true })
  })

  test('a grant wins over a function of its own with that name', async () => {
    wire({ functionGrants: ['own'] })
    define(null, 'own', () => 'THE APP')
    await start('main')
    assert.equal(answers.own, 'THE APP')
    assert.equal(answers['b:own'], 'OWN')
  })

  test('middleware of the app that wraps the workflow does not lift the limit', async () => {
    addGlobalMiddleware([
      async (_s: unknown, wire: any, next: any) => {
        if (wire.workflow) wire.workflow = { ...wire.workflow }
        await next()
      },
    ] as never)
    await start('main')
    assert.equal(answers.secret, refused)
    assert.equal(answers.own, 'OWN')
  })

  test("does not limit the app's middleware, nor an addon it calls by its own limits", async () => {
    wireAddon({ name: 'other', package: C, functionGrants: ['secret'] })
    define(C, 'run', (_s, _d, { workflow }) =>
      workflow.do('lent', 'secret', {}, { retries: 0 })
    )
    define(B, 'step', async (_s, _d, { rpc }) => {
      answers.nested = await attempt(() => rpc.invoke('c:run', {}))
    })
    addGlobalMiddleware([
      async (_s: unknown, { functionId, workflow }: any, next: any) => {
        if (functionId === 'run')
          answers.middleware = await attempt(() =>
            workflow.do('from the app', 'secret', {}, { retries: 0 })
          )
        await next()
      },
    ] as never)
    await start('main')
    assert.deepEqual(answers, { nested: 'SECRET', middleware: 'SECRET' })
  })
})
