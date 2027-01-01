import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { addFunction } from '../../../../src/function/function-runner.js'
import { pikkuState, resetPikkuState } from '../../../../src/pikku-state.js'
import { wireAddon } from '../../../../src/wirings/addon/wire-addon.js'
import { ContextAwareRPCService } from '../../../../src/wirings/rpc/rpc-runner.js'
import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'

const PKG = '@addon/b'
const logger = { info() {}, warn() {}, error() {}, debug() {} }
let ran: string[]

const define = (packageName: string | null, name: string, answer: string) => {
  pikkuState(packageName, 'function', 'meta')[name] = {
    pikkuFuncId: name,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as never
  pikkuState(packageName, 'rpc', 'meta')[name] = name as never
  addFunction(
    name,
    { auth: false, func: async () => void ran.push(answer) } as never,
    packageName
  )
}

const start = async (packageName: string | null, name: string) => {
  pikkuState(packageName, 'workflows', 'meta').graph = {
    name: 'graph',
    pikkuFuncId: 'graph',
    source: 'graph',
    auth: false,
    graphHash: 'hash',
    entryNodeIds: ['step'],
    nodes: { step: { nodeId: 'step', rpcName: 'send', retries: 0 } },
  } as never
  const ws = new InMemoryWorkflowService()
  const rpc = new ContextAwareRPCService(
    pikkuState(null, 'package', 'singletonServices') as never,
    {},
    { requiresAuth: false }
  )
  const { runId } = await ws.startWorkflow(
    name,
    {},
    { type: 'test' } as never,
    rpc as never,
    { inline: true }
  )
  return (await ws.getRunSteps(runId)).map(({ rpcName }) => rpcName)
}

beforeEach(() => {
  resetPikkuState()
  ran = []
  pikkuState(null, 'package', 'singletonServices', {
    config: {},
    logger,
  } as never)
  wireAddon({ name: 'b', package: PKG })
  define(null, 'send', 'the app')
  define(PKG, 'send', 'the addon')
})

test("a bare name in an addon's graph is the addon's function", async () => {
  assert.deepEqual(await start(PKG, 'b:graph'), ['b:send'])
  assert.deepEqual(ran, ['the addon'])
})

test("a bare name in the app's graph is the app's function", async () => {
  assert.deepEqual(await start(null, 'graph'), ['send'])
  assert.deepEqual(ran, ['the app'])
})
