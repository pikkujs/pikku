/**
 * End to end for `recover` and `compensate: false`: the meta under test is
 * what the Go inspector compiles from real `pikkuWorkflowGraph` source
 * (inspector-parity/fixtures/workflow_recover/wf.ts, golden.json), not a hand
 * built graph, and the walker runs it.
 */

import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../../src/pikku-state.js'
import { startInline } from './graph-test-harness.js'

const golden = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../../../inspector-parity/fixtures/workflow_recover/golden.json'
    ),
    'utf8'
  )
)
const compiled: Record<string, any> = golden.workflows.graphMeta

let failing: Set<string>
let log: string[]
let recoveringFrom: Record<string, any>

const rpc = {
  rpcWithWire: async (rpcName: string, _data: any, wire: any) => {
    log.push(rpcName)
    if (wire.graph?.recoveringFrom) {
      recoveringFrom[rpcName] = wire.graph.recoveringFrom
    }
    if (failing.has(rpcName)) throw new Error(`${rpcName} failed`)
    return { ok: true }
  },
}

const run = async (name: string) => {
  const ws = new InMemoryWorkflowService()
  const { runId } = await startInline(ws, name, {}, rpc)
  return { run: (await ws.getRun(runId))!, steps: await ws.getRunSteps(runId) }
}

beforeEach(() => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
  } as any)
  failing = new Set()
  log = []
  recoveringFrom = {}
  const workflows = pikkuState(null, 'workflows', 'meta') as Record<string, any>
  for (const [name, meta] of Object.entries(compiled)) {
    workflows[name] = meta
    for (const node of Object.values<any>(meta.nodes)) {
      pikkuState(null, 'rpc', 'meta')[node.rpcName] = node.rpcName
      pikkuState(null, 'function', 'meta')[node.rpcName] = {
        name: node.rpcName,
        pikkuFuncId: node.rpcName,
        sessionless: true,
        permissions: [],
        compensate: true,
      } as any
    }
  }
})

describe('compiled graph with recover', () => {
  test('the compiled meta carries recover, compensate and no recover-only entry', () => {
    const g = compiled.graphRecover
    assert.equal(g.nodes.charge.recover, 'fallbackCharge')
    assert.equal(g.nodes['send receipt'].compensate, false)
    assert.deepEqual(g.entryNodeIds, ['charge'])
    assert.equal(compiled.graphRecoverIgnore.nodes.audit.recover, 'ignore')
    assert.deepEqual(compiled.graphRecoverIgnore.nodes.notify.recover, ['done'])
  })

  test('the failing node runs its recover target, carrying its error', async () => {
    failing.add('chargeCard')

    const { run: record } = await run('graphRecover')

    assert.equal(record.status, 'completed')
    assert.ok(log.includes('chargeFallback'), `ran ${log.join(', ')}`)
    assert.equal(recoveringFrom.chargeFallback.nodeId, 'charge')
    assert.equal(
      recoveringFrom.chargeFallback.error.message,
      'chargeCard failed'
    )
    assert.ok(log.includes('shipOrder'))
    assert.ok(log.includes('sendReceipt'))
  })

  test('the recover target does not run when the node succeeds', async () => {
    const { run: record } = await run('graphRecover')

    assert.equal(record.status, 'completed')
    assert.ok(!log.includes('chargeFallback'))
  })

  test("recover: 'ignore' carries on past a failing node", async () => {
    failing.add('writeAudit')

    const { run: record } = await run('graphRecoverIgnore')

    assert.equal(record.status, 'completed')
    assert.ok(log.includes('sendNotice'))
  })

  test('compensate: false keeps a node out of the unwind', async () => {
    // `send receipt` is exempt and fails last; the nodes before it unwind.
    failing.add('sendReceipt')

    const { run: record } = await run('graphRecover')

    assert.equal(record.status, 'compensated')
    assert.ok(
      !log.includes('sendReceipt:compensate'),
      `compensated ${log.join(', ')}`
    )
    assert.ok(log.includes('shipOrder:compensate'))
    assert.ok(log.includes('chargeCard:compensate'))
  })
})
