/**
 * What a compiled scenario calls on its wire: the graph names a virtual user
 * (`{ virtualUser: 'shopper' }`), and the scenario runtime resolves it, so core
 * never learns what a virtual user is.
 */
import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  createScenarioRunner,
  writeContext,
} from '../../src/scenario/pikku-scenario-service.js'
import type { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { wireScheduler } from '@pikku/core/scheduler'
import type { VirtualUserClient } from '@pikku/core/services'

const noopLogger = { error() {}, info() {}, warn() {}, debug() {} }

const fakeVirtualUser = (
  name: string,
  handler: (rpcName: string, data: unknown) => Promise<unknown> = async () => ({
    ok: true,
  })
): VirtualUserClient & { calls: Array<[string, unknown]> } => {
  const calls: Array<[string, unknown]> = []
  return {
    name,
    email: `${name}@virtualuser.local`,
    calls,
    invoke: async (rpcName: string, data: unknown) => {
      calls.push([rpcName, data])
      return handler(rpcName, data)
    },
    invokeRaw: async (rpcName: string, data: unknown) => ({
      status: 200,
      ok: true,
      body: await handler(rpcName, data),
    }),
  } as any
}

const start = async (virtualUsers?: Record<string, VirtualUserClient>) => {
  pikkuState(null, 'package', 'singletonServices', {
    logger: noopLogger,
  } as any)
  const { workflowService, scenarioService } = createScenarioRunner()
  const ws = workflowService as InMemoryWorkflowService
  const runId = await ws.createRun('scn', {}, true, 'hash', {
    type: 'test',
  } as any)
  ws.registerInlineRun(runId)
  pikkuState(null, 'workflows', 'meta')['scn'] = { source: 'scenario' } as any
  if (virtualUsers) {
    await scenarioService.attachRunContext(
      runId,
      { source: 'scenario' },
      { virtualUsers }
    )
  }
  const wire: any = ws.createWorkflowWire('scn', runId, {
    rpcWithWire: async () => ({ viaRpc: true }),
  } as any)
  return { wire, ws, runId }
}

describe('a compiled scenario calls its wire with a virtual user named', () => {
  beforeEach(() => resetPikkuState())

  test('do runs the call as the named virtual user', async () => {
    const shopper = fakeVirtualUser('shopper')
    const { wire } = await start({ shopper })
    await wire.do(
      'places',
      'placeOrder',
      { sku: 's1' },
      { virtualUser: 'shopper' }
    )
    assert.deepEqual(shopper.calls, [['placeOrder', { sku: 's1' }]])
  })

  test('expectError, expectService, expectScore and expectEventually run as the named virtual user', async () => {
    const refused = fakeVirtualUser('refused', async () => {
      throw new Error('Forbidden')
    })
    const ops = fakeVirtualUser('ops', async (rpc) =>
      rpc === 'pikkuScenarioGetStubCalls'
        ? [{ service: 'email', method: 'send', args: [{ to: 'a@b.c' }] }]
        : rpc === 'pikkuScenarioGradeRun'
          ? { score: 0.9 }
          : { status: 'paid' }
    )
    const { wire } = await start({ refused, ops })

    assert.equal(
      await wire.expectError(
        'refused',
        'deleteTodo',
        {},
        { virtualUser: 'refused' }
      ),
      'Forbidden'
    )
    await wire.expectService('emailed', 'email.send', {
      virtualUser: 'ops',
      times: 1,
    })
    assert.deepEqual(
      await wire.expectScore('graded', 'run-1', 'brevity', {
        virtualUser: 'ops',
        atLeast: 0,
      }),
      { score: 0.9 }
    )
    const settled = await wire.expectEventually(
      'settles',
      'getOrder',
      {},
      (o: { status: string }) => o.status === 'paid',
      { virtualUser: 'ops', within: '1s', interval: 10 }
    )
    assert.deepEqual(settled, { status: 'paid' })
    assert.deepEqual(
      ops.calls.map((c) => c[0]),
      ['pikkuScenarioGetStubCalls', 'pikkuScenarioGradeRun', 'getOrder']
    )
  })

  test('a falsy option is honoured: times 0 fails a call that happened, atMost 0 fails a score above it', async () => {
    const ops = fakeVirtualUser('ops', async (rpc) =>
      rpc === 'pikkuScenarioGradeRun'
        ? { score: 0.5 }
        : [{ service: 'email', method: 'send', args: [] }]
    )
    const { wire } = await start({ ops })
    await assert.rejects(
      wire.expectService('never emailed', 'email.send', {
        virtualUser: 'ops',
        times: 0,
      }),
      /expected 0 call\(s\).*found 1/s
    )
    await assert.rejects(
      wire.expectScore('too high', 'run-1', 'brevity', {
        virtualUser: 'ops',
        atLeast: 0,
        atMost: 0,
      }),
      /between 0 and 0/
    )
  })

  test('a virtual user the run was not given fails every call that names one, before it runs', async () => {
    const admin = fakeVirtualUser('admin')
    const { wire } = await start({ admin })
    const refusal =
      /Scenario 'scn' runs '.*' as virtual user 'shopper', which this run was not given/
    const as = { virtualUser: 'shopper' }
    for (const call of [
      () => wire.do('d', 'rpc', {}, as),
      () => wire.given('g', 'step', {}, as),
      () => wire.when('w', 'step', {}, as),
      () => wire.then('t', 'step', {}, as),
      () => wire.expectError('e', 'rpc', {}, as),
      () => wire.expectService('s', 'a.b', as),
      () => wire.expectScore('c', 'run', 'scorer', as),
      () => wire.expectEventually('v', 'rpc', {}, () => true, as),
    ]) {
      await assert.rejects(async () => call(), refusal)
    }
    assert.deepEqual(admin.calls, [])
  })

  test('a run with no virtual users at all fails the same way', async () => {
    const { wire } = await start()
    await assert.rejects(
      async () => wire.do('d', 'rpc', {}, { virtualUser: 'shopper' }),
      /which this run was not given/
    )
  })

  test('a call without a virtual user is untouched', async () => {
    const { wire } = await start({ shopper: fakeVirtualUser('shopper') })
    assert.deepEqual(await wire.do('internal', 'rpc', {}), { viaRpc: true })
  })

  test("the wire exposes the run's virtual users, for the guard a scenario opens with", async () => {
    const shopper = fakeVirtualUser('shopper')
    const { wire } = await start({ shopper })
    assert.equal(wire.virtualUsers.shopper, shopper)
    const bare = await start()
    assert.equal(bare.wire.virtualUsers, undefined)
  })
})

describe('retries on a compiled scenario call', () => {
  beforeEach(() => resetPikkuState())

  test('an assertion is never retried unless the call says so', async () => {
    const ops = fakeVirtualUser('ops', async () => [])
    const { wire } = await start({ ops })
    await assert.rejects(
      wire.expectService('once', 'email.send', { virtualUser: 'ops' }),
      /expected at least one call/
    )
    assert.equal(ops.calls.length, 1)
    await assert.rejects(
      wire.expectService('twice', 'email.send', {
        virtualUser: 'ops',
        retries: 1,
        retryDelay: 1,
      }),
      /expected at least one call/
    )
    assert.equal(ops.calls.length, 3)
  })

  test('do passes no retries of its own, so the engine default applies', async () => {
    const { wire, ws } = await start({ shopper: fakeVirtualUser('shopper') })
    const seen: unknown[] = []
    const rpcStep = (ws as any).rpcStep.bind(ws)
    ;(ws as any).rpcStep = (...args: unknown[]) => {
      seen.push((args[5] as { retries?: number } | undefined)?.retries)
      return rpcStep(...args)
    }
    await wire.do('d', 'rpc', {}, { virtualUser: 'shopper' })
    assert.deepEqual(seen, [undefined])
  })
})

describe('a compiled scenario writes the context', () => {
  beforeEach(() => resetPikkuState())

  test('setContext sets the path the hooks read', async () => {
    const { wire } = await start({})
    wire.setContext(['orderId'], 'o1')
    assert.equal(wire.context.orderId, 'o1')
  })

  test('a path through a missing value throws, as the body did', () => {
    assert.throws(
      () => writeContext({}, ['order', 'id'], 'o1'),
      /Cannot set properties of undefined \(setting 'id'\)/
    )
    const context: Record<string, unknown> = { order: {} }
    writeContext(context, ['order', 'id'], 'o1')
    assert.deepEqual(context, { order: { id: 'o1' } })
  })
})

describe("the scenario API belongs to a scenario's wire", () => {
  beforeEach(() => resetPikkuState())

  test('a scenario wire declares its wire methods and the one property a graph may read', async () => {
    const { scenarioService } = createScenarioRunner()
    const declared = scenarioService.decorateWorkflowWire({} as any, {
      name: 'scn',
      runId: 'r1',
      rpcService: {},
      workflowMeta: { source: 'scenario' },
    })
    assert.deepEqual(declared?.readable, ['virtualUsers'])
    assert.deepEqual([...(declared?.methods ?? [])].sort(), [
      'do',
      'expectError',
      'expectEventually',
      'expectScore',
      'expectService',
      'given',
      'runScheduledTask',
      'setContext',
      'then',
      'when',
    ])
  })

  test("a plain workflow's wire gets none of it", async () => {
    pikkuState(null, 'package', 'singletonServices', {
      logger: noopLogger,
    } as any)
    const { workflowService } = createScenarioRunner()
    const ws = workflowService as InMemoryWorkflowService
    const runId = await ws.createRun('plain', {}, true, 'hash', {
      type: 'test',
    } as any)
    ws.registerInlineRun(runId)
    pikkuState(null, 'workflows', 'meta')['plain'] = { source: 'dsl' } as any
    const wire: any = ws.createWorkflowWire('plain', runId, {} as any)
    for (const method of [
      'expectError',
      'setContext',
      'runScheduledTask',
      'given',
      'virtualUsers',
    ]) {
      assert.equal(method in wire, false, method)
    }
  })

  test('a context path through __proto__, constructor or prototype is refused', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      assert.throws(
        () => writeContext({}, [key, 'polluted'], 1),
        /is not allowed/
      )
    }
    assert.equal(({} as any).polluted, undefined)
  })
})

describe('runScheduledTask is one recorded step', () => {
  beforeEach(() => resetPikkuState())

  test('a resumed run replays it instead of firing the task again', async () => {
    let fired = 0
    pikkuState(null, 'scheduler', 'meta')['sweep'] = {
      pikkuFuncId: 'scheduler_sweep',
      name: 'sweep',
      schedule: '0 0 * * *',
    }
    pikkuState(null, 'function', 'meta')['scheduler_sweep'] = {
      pikkuFuncId: 'scheduler_sweep',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    }
    wireScheduler({
      name: 'sweep',
      schedule: '0 0 * * *',
      func: {
        func: async () => {
          fired++
        },
        auth: false,
      },
    } as any)

    const { wire, ws, runId } = await start({})
    await wire.runScheduledTask('sweep')
    assert.equal(fired, 1)

    // A resumed pass starts a fresh replay of the same run and replays.
    await (ws as any).beginReplay(runId)
    const resumed: any = ws.createWorkflowWire('scn', runId, {} as any)
    await resumed.runScheduledTask('sweep')
    assert.equal(fired, 1)
  })
})
