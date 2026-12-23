import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  addFunction,
  runPikkuFunc,
} from '../../../src/function/function-runner.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'

const pkg = '@addon/relay-test'
const hostOnly = {
  clusterRelay: { subscribe() {}, publish() {} },
  eventHubRegistry: { add() {} },
}
const app = Object.freeze({
  ...hostOnly,
  hostTransport: hostOnly.clusterRelay,
  logger: { info() {}, warn() {}, error() {}, debug() {} },
  eventHub: { async publish() {} },
}) as unknown as CoreSingletonServices

beforeEach(() => {
  resetPikkuState()
  wireAddon({
    name: 'sample',
    package: pkg,
    globalSecrets: 'all',
    globalVariables: 'all',
  })
  pikkuState(null, 'package', 'singletonServices', app)
})

function assertScoped(services: object) {
  assert.equal('clusterRelay' in services, false)
  assert.equal('hostTransport' in services, false)
  assert.equal('wireTransport' in services, false)
  assert.equal('eventHubRegistry' in services, false)
  assert.equal((services as CoreSingletonServices).eventHub, app.eventHub)
}

test('even without a factory an addon inherits only the publisher', async () => {
  assertScoped(await getOrCreatePackageSingletonServices(pkg, app))
  assert.equal(app.clusterRelay, hostOnly.clusterRelay)
  assert.equal(app.eventHubRegistry, hostOnly.eventHubRegistry)
})

test('the factory, its cached result and reused wire services cannot expose relay controls', async () => {
  let calls = 0
  pikkuState(pkg, 'package', 'factories', {
    createSingletonServices: async (_config: unknown, services: object) => {
      calls++
      assertScoped(services)
      return { ...services, ...hostOnly }
    },
  } as never)
  assertScoped(await getOrCreatePackageSingletonServices(pkg, app))
  assertScoped(await getOrCreatePackageSingletonServices(pkg, app))
  assert.equal(calls, 1)
  pikkuState(pkg, 'function', 'meta').read = {
    pikkuFuncId: 'read',
    sessionless: true,
    permissions: [],
  } as never
  addFunction(
    'read',
    {
      auth: false,
      func: async (services: object) => {
        assertScoped(services)
        return true
      },
    } as never,
    pkg
  )
  const result = await runPikkuFunc('rpc', 'read', 'read', {
    singletonServices: app,
    wireServices: { ...hostOnly, wireTransport: hostOnly.clusterRelay },
    packageName: pkg,
    auth: false,
    wire: {},
    data: () => ({}),
  })
  assert.equal(result, true)
})
