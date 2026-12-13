import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { createScriptContent, ingestText } from '../script-content.js'
import assert from 'node:assert/strict'
import { test, describe } from 'node:test'

import type { ScenarioSurface } from '#pikku/scenario'
import { createScenarioRunner } from '@pikku/test/scenario'
import type { VirtualUserClient } from '@pikku/core/services'
import { pikkuState } from '@pikku/core/state'
import { rpcService } from '@pikku/core/rpc'

import '../../.pikku/pikku-bootstrap.gen.js'
// Scenarios are not in the main bootstrap by design — a server must never
// import a step body — so a test that runs one has to opt in explicitly.
import '#pikku/pikku-bootstrap-scenarios.gen.js'
import { createSingletonServices } from '../services.js'
import { createConfig } from '../config.js'
import {
  resetSurfaceLog,
  surfaceLog,
} from '../workflows/scenario/surface-bindings.steps.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
// Scenarios emit under `.pikku/scenarios/` — they have their own bootstrap so a
// server never imports a step body — while plain workflows stay under
// `.pikku/workflow/`. Both are searched because this file asserts on each.
const META_DIRS = [
  join(__dirname, '../../.pikku/scenarios/meta'),
  join(__dirname, '../../.pikku/workflow/meta'),
]

const content = createScriptContent(
  join(__dirname, '../../.pikku-runtime/script-content')
)

async function loadMeta(name: string) {
  const files = META_DIRS.flatMap((dir) => [
    join(dir, `${name}-verbose.gen.json`),
    join(dir, `${name}.gen.json`),
  ])
  for (const f of files) {
    let text: string
    try {
      text = await ingestText(content, f)
    } catch {
      continue // not generated: try the next candidate
    }
    return JSON.parse(text)
  }
  throw new Error(`Meta not found for workflow: ${name}`)
}

const fakeVirtualUser = (
  name: string
): VirtualUserClient & { calls: Array<{ rpcName: string; data: any }> } => {
  const calls: Array<{ rpcName: string; data: any }> = []
  const invokeRaw = async (rpcName: string, data: any) => {
    calls.push({ rpcName, data })
    const body = {
      id: data.orderId,
      customerId: 'customer-1',
      items: [],
      total: 0,
      status: 'processing',
      createdAt: 'now',
    }
    return {
      status: 200,
      ok: true,
      body,
      serialized: JSON.stringify(body),
    }
  }
  return {
    name,
    email: `${name}@virtualuser.local`,
    calls,
    invokeRaw,
    invoke: async (rpcName: string, data: any) =>
      (await invokeRaw(rpcName, data)).body,
    converse: async () => {
      throw new Error(
        `[verifier] virtual user '${name}' has no agent — this verifier only exercises virtual user RPC steps`
      )
    },
    sessionRoles: async () => null,
  }
}

describe('pikkuScenario verification', () => {
  test('meta: scenario is inspected with source scenario and all steps', async () => {
    const meta = await loadMeta('orderHealthScenario')
    assert.equal(meta.source, 'scenario')

    const nodes: Record<string, any> = meta.nodes || {}
    assert.ok(
      nodes['customer fetches the order'],
      `virtualUser step captured, got: ${Object.keys(nodes).join(', ')}`
    )
    assert.ok(nodes['internal re-read'], 'internal step captured')

    const calls = Object.values(nodes).filter((n: any) => n.flow === 'wireCall')
    assert.ok(calls.length >= 2, 'both do-steps are wire calls')
    assert.ok(
      calls.every(
        (n: any) => n.method === 'do' || n.method === 'expectEventually'
      ),
      'a scenario calls only scenario wire methods'
    )
    assert.ok(
      calls.every((n: any) => n.args[1] === 'orderGet'),
      'the calls name the real RPC'
    )
    assert.deepEqual(meta.wireMethods, ['do', 'expectEventually'])
  })

  test('codegen: defineVirtualUsers generates the typed registry, addresses and all', async () => {
    const gen = await import('#pikku/scenarios/pikku-virtual-users.gen.js')
    assert.deepEqual(Object.keys(gen.virtualUserConfigs).sort(), [
      'customer',
      'ops',
    ])
    assert.equal(gen.virtualUserConfigs.customer.jobTitle, 'Customer')
    // Nobody wrote this down: it is the virtual user id against
    // `scenarios.emailDomain`, computed once so the seed, a scenario run and a
    // virtual-user run cannot disagree about who they are signing in as.
    assert.equal(
      gen.virtualUserConfigs.customer.email,
      'customer@virtualuser.local'
    )

    const virtualUsers = gen.createVirtualUsers({
      apiUrl: 'http://localhost:9999/api',
      signIn: {
        login: async () => assert.fail('creating users must not sign them in'),
      },
    })
    assert.equal(virtualUsers.customer.name, 'customer')
    assert.equal(typeof virtualUsers.ops.invoke, 'function')
  })

  test('codegen: declaring virtual users does not declare a sign-in secret', async () => {
    const meta = JSON.parse(
      await ingestText(
        content,
        join(__dirname, '../../.pikku/secrets/pikku-secrets-meta.gen.json')
      )
    )
    assert.equal(meta['virtualUserVerifyKey'], undefined)
    assert.equal(meta['scenarioVirtualUserSecret'], undefined)
  })

  test('runtime: virtual user steps route through injected virtual users, internal steps stay in-process', async () => {
    const customer = fakeVirtualUser('customer')
    const ops = fakeVirtualUser('ops')

    const { workflowService } = createScenarioRunner()
    const singletonServices = await createSingletonServices(
      await createConfig(),
      { workflowService }
    )
    const rpc = rpcService.getContextRPCService(
      singletonServices as any,
      {},
      false
    )

    const { runId } = await workflowService.startWorkflow(
      'orderHealthScenario',
      { orderId: 'order-7' },
      { type: 'test' },
      rpc,
      { virtualUsers: { customer, ops } }
    )

    const deadline = Date.now() + 10_000
    let run = await workflowService.getRun(runId)
    while (run && run.status !== 'completed' && run.status !== 'failed') {
      if (Date.now() > deadline) {
        throw new Error(`scenario timed out (status: ${run.status})`)
      }
      await new Promise((resolve) => setTimeout(resolve, 25))
      run = await workflowService.getRun(runId)
    }

    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.deepEqual(run?.output, { status: 'processing', sameOrder: true })

    assert.deepEqual(
      customer.calls,
      [{ rpcName: 'orderGet', data: { orderId: 'order-7' } }],
      'customer step went through the virtual user exactly once'
    )
    assert.ok(ops.calls.length >= 1, 'expectEventually polled as ops')
    assert.ok(
      ops.calls.every((c) => c.rpcName === 'orderGet'),
      'ops polled the expected RPC'
    )
  })
})

/**
 * Drives a scenario to completion on a given run surface and hands back the
 * finished run, so each surface test is one call rather than its own poll loop.
 */
const runScenario = async (
  workflowName: string,
  input: unknown,
  surface: ScenarioSurface,
  virtualUsers?: Record<string, VirtualUserClient>
) => {
  resetSurfaceLog()
  const { workflowService, scenarioService } = createScenarioRunner()
  scenarioService.setRunSurface(surface)
  const singletonServices = await createSingletonServices(
    await createConfig(),
    {
      workflowService,
    }
  )
  const rpc = rpcService.getContextRPCService(
    singletonServices as any,
    {},
    false
  )

  // The in-memory engine runs the scenario inline and rethrows whatever the
  // step threw. Half of these tests are about a step that must throw, so the
  // throw is captured rather than escaping the helper.
  let thrown: unknown
  let runId: string | undefined
  try {
    ;({ runId } = await workflowService.startWorkflow(
      workflowName,
      input,
      { type: 'test' },
      rpc,
      virtualUsers ? { virtualUsers } : undefined
    ))
  } catch (err) {
    thrown = err
  }

  if (!runId) {
    return { run: undefined, thrown }
  }

  const deadline = Date.now() + 10_000
  let run = await workflowService.getRun(runId)
  while (run && run.status !== 'completed' && run.status !== 'failed') {
    if (Date.now() > deadline) {
      throw new Error(`scenario timed out (status: ${run.status})`)
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
    run = await workflowService.getRun(runId)
  }
  return { run, thrown }
}

describe('pikkuScenarioStep surface bindings', () => {
  test('scenario.do points a registered step at the scenario step methods before any RPC', async () => {
    const workflows = pikkuState(null, 'workflows', 'meta')
    const original = workflows.orderHealthScenario!
    const invalid = structuredClone(original)
    const call = invalid.nodes!['customer fetches the order'] as {
      args: unknown[]
    }
    call.args[1] = 'submitsTheOrder'
    const customer = fakeVirtualUser('customer')
    workflows.orderHealthScenario = invalid
    try {
      const { thrown, run } = await runScenario(
        'orderHealthScenario',
        { orderId: 'order-1' },
        'cli',
        {
          customer,
          ops: fakeVirtualUser('ops'),
        }
      )
      const error = thrown instanceof Error ? thrown : run?.error
      assert.match(
        error?.message ?? '',
        /scenario\.do.*RPC.*submitsTheOrder.*scenario step.*scenario\.given.*scenario\.when.*scenario\.then/
      )
      assert.deepEqual(customer.calls, [])
    } finally {
      workflows.orderHealthScenario = original
    }
  })

  test('meta: the surfaces a step declares are recorded for the coverage report', async () => {
    const meta = JSON.parse(
      await ingestText(
        content,
        join(
          __dirname,
          '../../.pikku/scenarios/pikku-scenario-functions-meta.gen.json'
        )
      )
    )
    assert.deepEqual(meta['submitsTheOrder']?.scenarioStepSurfaces, [
      'cli',
      'default',
    ])
    assert.deepEqual(meta['cancelsTheOrder']?.scenarioStepSurfaces, ['cli'])
  })

  test('an action runs exactly one binding — the run surface when it has one', async () => {
    const { run } = await runScenario(
      'surfaceBindingScenario',
      { orderId: 'order-1' },
      'cli'
    )
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.ok(
      surfaceLog.includes('submitsTheOrder:cli'),
      `expected the cli binding to run, got: ${surfaceLog.join(', ')}`
    )
    assert.ok(
      !surfaceLog.includes('submitsTheOrder:default'),
      'an action must not also run the fallback it did not need'
    )
  })

  test('an action falls back to default when the run surface has no binding', async () => {
    const { run } = await runScenario(
      'surfaceBindingScenario',
      { orderId: 'order-2' },
      'default'
    )
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.ok(
      surfaceLog.includes('submitsTheOrder:default'),
      `expected the default binding, got: ${surfaceLog.join(', ')}`
    )
  })

  test('an assertion runs every witness it has, surface first', async () => {
    const { run } = await runScenario(
      'surfaceBindingScenario',
      { orderId: 'order-3' },
      'cli'
    )
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    const witnesses = surfaceLog.filter((entry) =>
      entry.startsWith('seesTheOrderSettled:')
    )
    assert.deepEqual(
      witnesses,
      ['seesTheOrderSettled:cli', 'seesTheOrderSettled:default'],
      'a then is not an alternative — both witnesses run, and the surface goes first so a wrong page is what fails'
    )
    assert.deepEqual(run?.output, { status: 'settled' })
  })

  test('a default run pays for one witness, not two', async () => {
    const { run } = await runScenario(
      'surfaceBindingScenario',
      { orderId: 'order-4' },
      'default'
    )
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.deepEqual(
      surfaceLog.filter((entry) => entry.startsWith('seesTheOrderSettled:')),
      ['seesTheOrderSettled:default']
    )
  })

  test('witnesses that disagree fail the run rather than reporting a pass', async () => {
    const { thrown } = await runScenario(
      'surfaceDisagreementScenario',
      { orderId: 'order-5' },
      'cli'
    )
    assert.match(
      String((thrown as Error)?.message),
      /observed different things on different surfaces/,
      'a page and a database that disagree is the bug the phase exists to catch'
    )
    assert.deepEqual((thrown as any)?.expected, {
      surface: 'cli',
      observed: { status: 'paid' },
    })
    assert.deepEqual((thrown as any)?.actual, {
      surface: 'default',
      observed: { status: 'pending' },
    })
  })

  test('a step that declares a virtual user is given it on the wire', async () => {
    const customer = fakeVirtualUser('customer')
    const { run } = await runScenario(
      'virtualUserGreetingScenario',
      undefined,
      'default',
      { customer }
    )
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.deepEqual(run?.output, { virtualUser: 'customer' })
    assert.ok(
      surfaceLog.includes('greetsAsItsVirtualUser:customer'),
      `the body ran as the virtual user it was passed, got: ${surfaceLog.join(', ')}`
    )
  })

  test('an action with no binding for the run and no default fails loudly', async () => {
    const { thrown } = await runScenario(
      'surfaceUnrunnableScenario',
      { orderId: 'order-6' },
      'default'
    )
    assert.match(
      String((thrown as Error)?.message),
      /declares no binding for 'default'/
    )
    assert.deepEqual((thrown as any)?.declared, ['cli'])
  })
})

describe('a compiled scenario makes the wire calls its graph says', () => {
  /** A virtual user that answers like the server would, and records what it was asked. */
  const scripted = (name: string) => {
    const calls: Array<{ rpcName: string; data: any }> = []
    const invokeRaw = async (rpcName: string, data: any) => {
      calls.push({ rpcName, data })
      const body = answer(rpcName, data)
      return { status: 200, ok: true, body, serialized: JSON.stringify(body) }
    }
    const answer = (rpcName: string, data: any): unknown => {
      if (rpcName === 'pikkuScenarioGetStubCalls') {
        return [
          {
            service: 'emailService',
            method: 'send',
            args: [{ to: 'customer-1' }],
          },
        ]
      }
      if (rpcName === 'pikkuScenarioGradeRun') return { score: 0.9 }
      return {
        id: data.orderId,
        customerId: 'customer-1',
        status: 'processing',
      }
    }
    const client: VirtualUserClient & { calls: typeof calls } = {
      name,
      email: `${name}@virtualuser.local`,
      calls,
      invokeRaw,
      invoke: async (rpcName: string, data: any) => {
        if (data?.orderId === 'missing') throw new Error('order not found')
        return (await invokeRaw(rpcName, data)).body
      },
      converse: async () => {
        throw new Error('no agent')
      },
      sessionRoles: async () => null,
    }
    return client
  }

  test('runs from the compiled graph, as the virtual users it names', async () => {
    const customer = scripted('customer')
    const ops = scripted('ops')
    const { workflowService } = createScenarioRunner()
    const singletonServices = await createSingletonServices(
      await createConfig(),
      { workflowService }
    )
    const rpc = rpcService.getContextRPCService(
      singletonServices as any,
      {},
      false
    )
    const { runId } = await workflowService.startWorkflow(
      'everyCallScenario',
      { orderId: 'order-9' },
      { type: 'test' },
      rpc,
      { virtualUsers: { customer, ops } }
    )
    const run = await workflowService.getRun(runId)
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.deepEqual(run?.output, {
      status: 'processing',
      refusal: 'order not found',
      score: 0.9,
    })
    assert.deepEqual(customer.calls, [
      { rpcName: 'orderGet', data: { orderId: 'order-9' } },
    ])
    assert.deepEqual(
      ops.calls.map((c) => c.rpcName),
      ['orderGet', 'pikkuScenarioGetStubCalls', 'pikkuScenarioGradeRun']
    )
    const meta = await loadMeta('everyCallScenario')
    assert.equal(meta.source, 'scenario')
    assert.equal(
      meta.nodes['the unknown order is refused'].method,
      'expectError'
    )
  })

  test("a returned call is the scenario's output, as it is when the body runs", async () => {
    const customer = scripted('customer')
    const { workflowService } = createScenarioRunner()
    const singletonServices = await createSingletonServices(
      await createConfig(),
      { workflowService }
    )
    const rpc = rpcService.getContextRPCService(
      singletonServices as any,
      {},
      false
    )
    const { runId } = await workflowService.startWorkflow(
      'returnsCallScenario',
      { orderId: 'order-3' },
      { type: 'test' },
      rpc,
      { virtualUsers: { customer } }
    )
    const run = await workflowService.getRun(runId)
    assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
    assert.equal((run?.output as any)?.id, 'order-3')
  })

  test('a scenario whose virtual user is missing fails at its guard, before any call', async () => {
    const customer = scripted('customer')
    const { workflowService } = createScenarioRunner()
    const singletonServices = await createSingletonServices(
      await createConfig(),
      { workflowService }
    )
    const rpc = rpcService.getContextRPCService(
      singletonServices as any,
      {},
      false
    )
    await assert.rejects(
      workflowService.startWorkflow(
        'everyCallScenario',
        { orderId: 'order-9' },
        { type: 'test' },
        rpc,
        { virtualUsers: { customer } }
      ),
      /needs the customer and ops virtual users/
    )
    assert.deepEqual(customer.calls, [])
  })
})
