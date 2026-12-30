import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { addFunction } from '../../../src/function/function-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  AddonNotUsedError,
  ContextAwareRPCService,
} from '../../../src/wirings/rpc/rpc-runner.js'
import { createAgentRPC } from '../../../src/wirings/agent/agent-rpc.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import { wireRemoteAddon } from '../../../src/wirings/addon/wire-remote-addon.js'
import {
  AddonUsesShadowedError,
  mapAddonCall,
} from '../../../src/wirings/addon/addon-reach.js'

/**
 * An addon calls another by the alias its package.json declares
 * (`pikku.uses: { stripe: '@acme/addon-stripe@^0.12.0' }`), and the host maps
 * the alias to whatever it wired, locally or remotely. The addon's code and its
 * types do not change with the transport; what it may reach does not grow with
 * what the host happens to have wired.
 */

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
}

const registerFunction = (funcName: string, packageName: string) => {
  addFunction(funcName, { func: async () => funcName } as never, packageName)
  pikkuState(packageName, 'function', 'meta')[funcName] = {
    name: funcName,
    sessionless: true,
    permissions: [],
  } as never
}

const started: string[] = []

const billing = () =>
  new ContextAwareRPCService(
    {
      logger,
      workflowService: {
        startWorkflow: async (name: string) => {
          started.push(name)
          return { runId: 'r' }
        },
      },
    } as never,
    {
      wireType: 'http',
      wireId: 'billing',
      addonNamespace: 'billing',
    } as never,
    { requiresAuth: false },
    '@acme/addon-billing'
  )

describe('an addon calls another by the alias it declared', () => {
  beforeEach(() => {
    resetPikkuState()
    started.length = 0
    pikkuState(null, 'package', 'singletonServices', { logger } as never)
    registerFunction('charge', '@acme/addon-stripe')
    registerFunction('reveal', '@acme/addon-vault')
    wireAddon({ name: 'vault', package: '@acme/addon-vault' })
  })

  test('the alias reaches the local instance the host mapped it to', async () => {
    wireAddon({ name: 'payments', package: '@acme/addon-stripe' })
    wireAddon({
      name: 'billing',
      package: '@acme/addon-billing',
      uses: { stripe: 'payments' },
    })
    assert.equal(await billing().rpc('stripe:charge', {}), 'charge')
    assert.equal(
      await billing().rpcWithWire('stripe:charge', {}, {} as never),
      'charge'
    )
    await billing().startWorkflow('stripe:refund', {})
    assert.deepEqual(started, ['payments:refund'])
  })

  describe('the same alias, wired remotely', () => {
    const realFetch = globalThis.fetch
    const urls: string[] = []

    beforeEach(() => {
      urls.length = 0
      globalThis.fetch = (async (url: unknown) => {
        urls.push(String(url))
        return { ok: true, status: 200, text: async () => '"remote-charge"' }
      }) as never
    })

    afterEach(() => {
      globalThis.fetch = realFetch
    })

    test('reaches the remote instance, with no change to the call', async () => {
      wireRemoteAddon({
        name: 'payments',
        package: '@acme/addon-stripe',
        serverUrl: 'https://stripe.example.com',
      })
      wireAddon({
        name: 'billing',
        package: '@acme/addon-billing',
        uses: { stripe: 'payments' },
      })
      assert.equal(await billing().rpc('stripe:charge', {}), 'remote-charge')
      assert.deepEqual(urls, ['https://stripe.example.com/rpc/charge'])
    })
  })

  describe('the host granting less than the addon declared', () => {
    beforeEach(() => {
      wireAddon({ name: 'payments', package: '@acme/addon-stripe' })
      // billing declared `stripe`, the host mapped nothing.
      wireAddon({ name: 'billing', package: '@acme/addon-billing' })
    })

    test('refuses the call through invoke', async () => {
      await assert.rejects(
        () => billing().rpc('stripe:charge', {}),
        AddonNotUsedError
      )
      await assert.rejects(
        () => billing().rpcWithWire('stripe:charge', {}, {} as never),
        AddonNotUsedError
      )
    })

    test('refuses to start a workflow, and nothing starts', async () => {
      await assert.rejects(
        () => billing().startWorkflow('stripe:refund', {}),
        AddonNotUsedError
      )
      assert.deepEqual(started, [])
    })

    test('refuses to run or stream an agent', async () => {
      const agent = createAgentRPC(
        { addonNamespace: 'billing' } as never,
        {} as never
      )
      await assert.rejects(
        () => agent.run('stripe:support', { message: 'hi' } as never),
        AddonNotUsedError
      )
      await assert.rejects(
        () =>
          agent.stream('stripe:support', {
            message: 'hi',
            threadId: 't',
            resourceId: 'r',
          }),
        AddonNotUsedError
      )
    })

    test('does not let the addon reach the target by its wired name instead', async () => {
      await assert.rejects(
        () => billing().rpc('payments:charge', {}),
        AddonNotUsedError
      )
    })
  })

  test('an addon runs its own agent by its bare name, whatever the app calls its own', async () => {
    wireAddon({ name: 'billing', package: '@acme/addon-billing' })
    // Only the addon's own can be asked without a session.
    pikkuState('@acme/addon-billing', 'agent', 'agents').set('helper', {
      name: 'helper',
      model: 'x/y',
      auth: false,
    } as never)
    pikkuState(null, 'agent', 'agents').set('helper', {
      name: 'the app’s own',
      model: 'x/y',
    } as never)
    const agent = createAgentRPC(
      { addonNamespace: 'billing' } as never,
      {} as never
    )
    const input = { message: 'hi', threadId: 't', resourceId: 'r' }
    const answer = (name: string) =>
      agent.run(name, input).catch((error: Error) => error.name)
    assert.equal(await answer('helper'), await answer('billing:helper'))
    assert.notEqual(await answer('helper'), 'MissingSessionError')
    const app = createAgentRPC({} as never, {} as never)
    await assert.rejects(() => app.run('helper', input), {
      name: 'MissingSessionError',
    })
  })

  test('from outside, an addon reaches only an agent that is exposed itself', async () => {
    wireAddon({ name: 'billing', package: '@acme/addon-billing' })
    const helper = (expose: boolean) =>
      ({ name: 'helper', model: 'x/y', expose }) as never
    pikkuState('@acme/addon-billing', 'agent', 'agents').set(
      'helper',
      helper(false)
    )
    pikkuState(null, 'agent', 'agents').set('helper', helper(true))
    const { run, stream, approve } = createAgentRPC(
      { addonNamespace: 'billing' } as never,
      {} as never,
      true
    )
    const input = { message: 'hi', threadId: 't', resourceId: 'r' }
    for (const call of [
      () => run('helper', input),
      () => stream('helper', input),
      () => approve('run', [], 'helper'),
    ])
      await assert.rejects(call, { name: 'NotFoundError' })
  })

  test("an agent call is mapped like any other: the alias names the host's instance", () => {
    wireAddon({
      name: 'billing',
      package: '@acme/addon-billing',
      uses: { stripe: 'payments' },
    })
    assert.equal(mapAddonCall('billing', 'stripe:support'), 'payments:support')
    assert.equal(mapAddonCall('billing', 'billing:own'), 'billing:own')
    assert.equal(mapAddonCall(undefined, 'stripe:support'), 'stripe:support')
    assert.throws(() => mapAddonCall('billing', 'vault:x'), AddonNotUsedError)
  })

  describe("an alias that is also the addon's own mount", () => {
    // The addon's own namespace wins in mapAddonCall, so `uses: { cloud: 'cloudApi' }`
    // on an addon mounted as `cloud` could never reach cloudApi: 'cloud:fn' is itself.
    test("the addon's own namespace wins, so the mapping is dead", () => {
      pikkuState(null, 'addons', 'packages').set('cloud', {
        package: '@acme/addon-cloud-cli',
        uses: { cloud: 'cloudApi' },
      } as never)
      assert.equal(
        mapAddonCall('cloud', 'cloud:getProjectStatus'),
        'cloud:getProjectStatus'
      )
    })

    test('mounted under another name, the same alias reaches the dependency', () => {
      wireAddon({
        name: 'cloudCli',
        package: '@acme/addon-cloud-cli',
        uses: { cloud: 'cloudApi' },
      })
      assert.equal(
        mapAddonCall('cloudCli', 'cloud:getProjectStatus'),
        'cloudApi:getProjectStatus'
      )
      assert.equal(mapAddonCall('cloudCli', 'cloudCli:own'), 'cloudCli:own')
    })

    test('wireAddon refuses the collision instead of leaving it dead', () => {
      assert.throws(
        () =>
          wireAddon({
            name: 'cloud',
            package: '@acme/addon-cloud-cli',
            uses: { cloud: 'cloudApi' },
          }),
        AddonUsesShadowedError
      )
      assert.doesNotThrow(() =>
        wireAddon({
          name: 'cloud',
          package: '@acme/addon-cloud-cli',
          uses: { cloud: 'cloud' },
        })
      )
    })
  })
})
