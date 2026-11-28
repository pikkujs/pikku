import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { createScenarioRunner } from '../../src/scenario/pikku-scenario-service.js'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { addWorkflow } from '@pikku/core/workflow'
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
  { input = {}, source = 'scenario' as 'scenario' | 'dsl', rpc = {} } = {}
) => {
  const { workflowService: ws, scenarioService } = createScenarioRunner()

  pikkuState(null, 'package', 'singletonServices', {
    logger: noopLogger,
    marker: 'singleton',
  } as any)

  const metaState = pikkuState(null, 'workflows', 'meta')
  metaState[name] = {
    name,
    pikkuFuncId: name,
    source,
    graphHash: `${name}-hash`,
  } as any

  const functionMetaState = pikkuState(null, 'function', 'meta')
  functionMetaState[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as any

  addWorkflow(name, config as any)

  let error: any
  try {
    await ws.startWorkflow(name, input, {} as any, rpc as never, {
      virtualUsers,
    })
  } catch (e: any) {
    error = e
  }
  const runs = await ws.listRuns({ workflowName: name })
  const run = runs[0]
  return { error, run, ws }
}

describe('scenario before/after hooks', () => {
  beforeEach(() => resetPikkuState())

  test('a failing after hook undoes what the scenario did', async () => {
    const calls: string[] = []
    pikkuState(null, 'rpc', 'meta')['seed'] = 'seed'
    pikkuState(null, 'function', 'meta')['seed'] = {
      name: 'seed',
      pikkuFuncId: 'seed',
      sessionless: true,
      permissions: [],
      compensate: true,
    } as never

    const { error, run } = await runScenario(
      'hooksAfterFailsOverWork',
      {
        after: async () => {
          throw new Error('teardown broke')
        },
        func: async (_services: unknown, _data: unknown, wire: any) => {
          await wire.workflow.do('Seed', 'seed', {})
          return {}
        },
      },
      {
        rpc: {
          rpcWithWire: async (rpcName: string) => {
            calls.push(rpcName)
            return {}
          },
        },
      }
    )

    assert.match(error.message, /teardown broke/)
    assert.equal(run!.status, 'compensated')
    assert.match(run!.error!.message!, /teardown broke/)
    assert.deepEqual(calls, ['seed', 'seed:compensate'])
  })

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
