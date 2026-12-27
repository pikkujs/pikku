/**
 * Verifies that a DSL workflow's compiled graph carries everything its body
 * computes, so the graph alone can run it: accumulators inside a loop become
 * set nodes, and a step reads the accumulator, not an input field of the same name.
 */

import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import assert from 'node:assert/strict'
import { test, describe } from 'node:test'
import { createScriptContent, ingestText } from '../script-content.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const META_DIR = join(__dirname, '../../.pikku/workflow/meta')
const content = createScriptContent(
  join(__dirname, '../../.pikku-runtime/script-content')
)

type Node = Record<string, any>

const loadGraph = async (name: string): Promise<Record<string, Node>> => {
  const text = await ingestText(content, join(META_DIR, `${name}.gen.json`))
  return JSON.parse(text).nodes
}

const chain = (nodes: Record<string, Node>, start?: string): Node[] => {
  const out: Node[] = []
  for (let id = start; id; id = nodes[id]?.next) out.push(nodes[id]!)
  return out
}

describe('compiled DSL graph', () => {
  test('partialCancellationWorkflow keeps its loop accumulators as set nodes', async () => {
    const nodes = await loadGraph('partialCancellationWorkflow')
    const loop = Object.values(nodes).find(
      (n) => n.flow === 'fanout' && n.mode === 'sequential'
    )
    assert.ok(loop, 'the for..of loop is a fanout node')
    const body = chain(nodes, loop.childEntry)
    const sets = body.filter((n) => n.flow === 'set').map((n) => n.variable)
    assert.deepEqual(sets.sort(), ['itemsCancelled', 'refundAmount'])
    const refund = body.find((n) => n.variable === 'refundAmount')!
    assert.deepEqual(refund.expr, [
      '+',
      ['state', 'refundAmount'],
      ['*', ['item', 'item', 'price'], ['item', 'item', 'quantity']],
    ])
  })

  test('partialCancellationWorkflow refunds the accumulated amount', async () => {
    const nodes = await loadGraph('partialCancellationWorkflow')
    const refundStep = Object.values(nodes).find(
      (n) => n.rpcName === 'paymentRefund'
    )
    assert.ok(refundStep, 'the refund step is in the graph')
    const amount = (refundStep.inputExpr as unknown[])
      .slice(1)
      .find((entry: any) => entry[0] === 'amount') as unknown[]
    assert.deepEqual(amount?.[1], ['state', 'refundAmount'])
  })
})
