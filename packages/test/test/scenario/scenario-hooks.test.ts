import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { createScenarioRunner } from '../../src/scenario/pikku-scenario-service.js'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { defineBodyWorkflow } from '../../src/service-tests/body-workflow.js'
import type { VirtualUserClients } from '@pikku/core/services'

const noopLogger = {
  error() {},
  info() {},
  warn() {},
  debug() {},
}

const virtualUsers = {
  admin: {
    name: 'admin',
    email: 'admin@virtualuser.local',
    invoke: async () => ({}),
    invokeRaw: async () => ({ status: 200, ok: true, body: {} }),
  },
} as unknown as VirtualUserClients

type ScenarioHooks = {
  before?: (services: any, data: any, wire: any) => Promise<void> | void
  after?: (services: any, data: any, wire: any) => Promise<void> | void
}

const runScenario = async (
  name: string,
  config: ScenarioHooks & { func: (...args: any[]) => any },
  { input = {}, source = 'scenario' as 'scenario' | 'dsl' } = {}
) => {
  const { workflowService: ws, scenarioService } = createScenarioRunner()

  pikkuState(null, 'package', 'singletonServices', {
    logger: noopLogger,
    marker: 'singleton',
  } as any)

  const { func, ...hooks } = config
  defineBodyWorkflow(
    ws,
    name,
    (_workflow, data, wire) => func({ marker: 'singleton' }, data, wire),
    { source, config: hooks }
  )

  let error: any
  try {
    await ws.startWorkflow(name, input, {} as any, {}, { virtualUsers })
  } catch (e: any) {
    error = e
  }
  const runs = await ws.listRuns({ workflowName: name })
  const run = runs[0]
  return { error, run, ws }
}

describe('scenario before/after hooks', () => {
  beforeEach(() => resetPikkuState())

  test('before runs, then the scenario, then after', async () => {
    const order: string[] = []
    await runScenario('hooksOrder', {
      before: async () => {
        order.push('before')
      },
      after: async () => {
        order.push('after')
      },
      func: async () => {
        order.push('func')
        return { ok: true }
      },
    })
    assert.deepEqual(order, ['before', 'func', 'after'])
  })

  test("an addon's scenario has the scenario's methods in both hooks", async () => {
    const pkg = '@addon/b'
    const { workflowService: ws } = createScenarioRunner()
    pikkuState(null, 'package', 'singletonServices', {
      logger: noopLogger,
    } as any)
    pikkuState(null, 'addons', 'packages').set('b', { package: pkg })
    pikkuState(pkg, 'package', 'factories', {
      createSingletonServices: async () => ({ logger: noopLogger }),
    } as any)
    const seen: string[] = []
    const look = (at: string) => async (_s: any, _d: any, wire: any) => {
      seen.push(`${at} ${typeof wire.scenario.expectEventually}`)
    }
    const meta = { name: 's', pikkuFuncId: 's', sessionless: true }
    pikkuState(pkg, 'function', 'meta').s = meta as any
    pikkuState(pkg, 'function', 'functions').set('s', {
      auth: false,
      func: async () => {},
    } as any)
    pikkuState(pkg, 'workflows', 'meta').s = {
      name: 's',
      pikkuFuncId: 's',
      source: 'scenario',
      graphHash: 's',
      entryNodeIds: ['out'],
      nodes: { out: { nodeId: 'out', flow: 'return' } },
    } as any
    pikkuState(pkg, 'workflows', 'registrations').set('s', {
      name: 's',
      func: { before: look('before'), after: look('after') },
    } as any)
    await ws.startWorkflow('b:s', {}, {} as any, {} as any, { virtualUsers })
    assert.deepEqual(seen, ['before function', 'after function'])
  })

  test('after still runs when the scenario throws', async () => {
    const order: string[] = []
    const { error, run } = await runScenario('hooksAfterOnFailure', {
      after: async () => {
        order.push('after')
      },
      func: async () => {
        order.push('func')
        throw new Error('scenario blew up')
      },
    })
    assert.deepEqual(order, ['func', 'after'])
    assert.equal(error?.message, 'scenario blew up')
    assert.equal(run?.status, 'failed')
  })

  test('before throwing skips the scenario but still runs after', async () => {
    const order: string[] = []
    const { error, run } = await runScenario('hooksBeforeThrows', {
      before: async () => {
        order.push('before')
        throw new Error('setup failed')
      },
      after: async () => {
        order.push('after')
      },
      func: async () => {
        order.push('func')
        return { ok: true }
      },
    })
    assert.deepEqual(order, ['before', 'after'], 'the func must not run')
    assert.match(String(error?.message), /setup failed/)
    assert.equal(run?.status, 'failed')
  })

  test('after throwing fails a run that would otherwise have passed', async () => {
    const { error, run } = await runScenario('hooksAfterThrows', {
      after: async () => {
        throw new Error('teardown failed')
      },
      func: async () => ({ ok: true }),
    })
    assert.match(String(error?.message), /teardown failed/)
    assert.equal(run?.status, 'failed')
  })

  test('after throwing never masks the original failure', async () => {
    const { error } = await runScenario('hooksAfterMasks', {
      after: async () => {
        throw new Error('teardown failed')
      },
      func: async () => {
        throw new Error('the real failure')
      },
    })
    assert.equal(
      error?.message,
      'the real failure',
      'the scenario failure must be what the caller sees'
    )
    assert.match(
      String((error as any)?.cause?.message),
      /teardown failed/,
      'the teardown failure must survive as the cause'
    )
  })

  test('hooks receive the services, the input and the run virtual users', async () => {
    const seen: any[] = []
    await runScenario(
      'hooksArgs',
      {
        before: async (services, data, wire) => {
          seen.push({
            marker: services.marker,
            data,
            virtualUser: wire?.virtualUsers?.admin?.name,
          })
        },
        after: async (services, data, wire) => {
          seen.push({
            marker: services.marker,
            data,
            virtualUser: wire?.virtualUsers?.admin?.name,
          })
        },
        func: async () => ({ ok: true }),
      },
      { input: { seed: 7 } }
    )
    assert.deepEqual(seen, [
      { marker: 'singleton', data: { seed: 7 }, virtualUser: 'admin' },
      { marker: 'singleton', data: { seed: 7 }, virtualUser: 'admin' },
    ])
  })

  test('after reads what the body wrote to the scenario context', async () => {
    // The reason the context exists: a hook's `data` is only ever the run's
    // *input*, never what the body produced. The context is the channel the
    // body writes that through, and it reaches the hook on the shared wire.
    let seen: any
    await runScenario('contextHandover', {
      after: async (_services, _data, wire) => {
        seen = { ...wire.scenario.context }
      },
      func: async (_services, _data, wire) => {
        wire.scenario.context.projectId = 'p_1'
        return { projectId: 'p_1' }
      },
    })
    assert.deepEqual(seen, { projectId: 'p_1' })
  })

  test('after sees the context of a body that threw after writing it', async () => {
    // The failing path is the one that matters — a passing run could have
    // returned the ids instead.
    let seen: any
    const { error } = await runScenario('contextOnFailure', {
      after: async (_services, _data, wire) => {
        seen = { ...wire.scenario.context }
      },
      func: async (_services, _data, wire) => {
        wire.scenario.context.projectId = 'p_2'
        throw new Error('body blew up')
      },
    })
    assert.equal(error?.message, 'body blew up')
    assert.deepEqual(seen, { projectId: 'p_2' })
  })

  test('before, the body and after all share one context object', async () => {
    let seen: any
    await runScenario('contextShared', {
      before: async (_services, _data, wire) => {
        wire.scenario.context.seededBy = 'before'
      },
      after: async (_services, _data, wire) => {
        seen = { ...wire.scenario.context }
      },
      func: async (_services, _data, wire) => {
        assert.equal(wire.scenario.context.seededBy, 'before')
        wire.scenario.context.addedBy = 'func'
        return { ok: true }
      },
    })
    assert.deepEqual(seen, { seededBy: 'before', addedBy: 'func' })
  })

  test('hooks are scenario-only — a plain DSL workflow never runs them', async () => {
    const order: string[] = []
    await runScenario(
      'hooksNotForWorkflows',
      {
        before: async () => {
          order.push('before')
        },
        after: async () => {
          order.push('after')
        },
        func: async () => {
          order.push('func')
          return { ok: true }
        },
      },
      { source: 'dsl' }
    )
    assert.deepEqual(order, ['func'])
  })
})

describe('a scenario step with a target that is not a string', () => {
  beforeEach(() => resetPikkuState())

  test('fails with the scenario runtime’s own error, naming what it got', async () => {
    const { error } = await runScenario('badTarget', {
      func: async (_services: any, _data: any, { scenario }: any) => {
        await scenario.given('does something', 42)
      },
    })
    assert.equal(error?.constructor?.name, 'ScenarioStepNameNotString')
    assert.match(error.message, /must be a string\. Received: number/)
  })
})

describe('scenario.do target diagnostics', () => {
  beforeEach(() => resetPikkuState())

  test('a registered scenario step points to the scenario step methods', async () => {
    pikkuState(null, 'function', 'meta').findsMainStage = {
      pikkuFuncId: 'findsMainStage',
      scenarioStep: true,
    } as any
    const { error } = await runScenario('wrongMethod', {
      func: async (_services, _data, { scenario }) =>
        scenario.do(
          'Find stage',
          'findsMainStage',
          {},
          { virtualUser: virtualUsers.admin }
        ),
    })
    assert.match(
      error?.message,
      /scenario\.do.*RPC.*findsMainStage.*scenario step.*scenario\.given.*scenario\.when.*scenario\.then/
    )
  })

  test('addon steps are looked up in the package for both forms of the target', () => {
    pikkuState(null, 'addons', 'packages').set('shop', {
      package: '@vendor/shop',
    } as never)
    pikkuState('@vendor/shop', 'function', 'meta').checkout = {
      pikkuFuncId: 'checkout',
      scenarioStep: true,
    } as never
    const { scenarioService } = createScenarioRunner()
    const wire = { do: () => {} } as any
    scenarioService.decorateWorkflowWire(wire, {
      name: 'shop:buy',
      runId: 'test',
      rpcService: {},
      addonNamespace: 'shop',
      workflowMeta: { source: 'scenario' },
    })
    for (const target of ['checkout', 'shop:checkout']) {
      assert.throws(
        () =>
          wire.do('Checkout', target, {}, { virtualUser: virtualUsers.admin }),
        /registered scenario step/
      )
    }
  })

  test('an ordinary RPC still reaches its virtual user', async () => {
    const { error, run } = await runScenario('ordinaryRpc', {
      func: async (_services, _data, { scenario }) =>
        scenario.do(
          'Find stage',
          'fetchStage',
          {},
          { virtualUser: virtualUsers.admin }
        ),
    })
    assert.equal(error, undefined)
    assert.equal(run.status, 'completed')
  })
})
