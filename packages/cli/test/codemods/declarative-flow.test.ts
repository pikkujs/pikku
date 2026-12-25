import { test } from 'node:test'
import assert from 'node:assert/strict'
import { declarativeFlow } from '../../src/codemods/declarative-flow.js'

const run = (source: string) => declarativeFlow.transform(source, 'flow.ts')

test('moves the declarative API, wiring and literal addon calls once', () => {
  const result =
    run(`import { pikkuWorkflowGraph } from '#pikku/workflow/pikku-workflow-types.gen.js'
import { wireAddon } from '#pikku/addon'
import { ref } from '#pikku/function'
import type { GraphNodeConfig, PikkuWorkflowGraphResult as Result } from '@pikku/core/workflow'
wireAddon({ name: 'graph', package: '@pikku/addon-graph' })
const flow = pikkuWorkflowGraph({ nodes: { calculate: 'graph:math' }, description: 'graph:math' })
const tool = ref("graph:sleep")`)
  assert.ok(result.includes('import { pikkuFlow }'))
  assert.ok(result.includes('FlowNodeConfig, PikkuFlowResult as Result'))
  assert.ok(
    result.includes("wireAddon({ name: 'flow', package: '@pikku/addon-flow' })")
  )
  assert.ok(
    result.includes(
      "pikkuFlow({ nodes: { calculate: 'flow:math' }, description: 'graph:math' })"
    )
  )
  assert.ok(result.includes('ref("flow:sleep")'))
  assert.equal(run(result), result)
})

test('changes the wire key while keeping local bindings and unrelated objects', () => {
  const result =
    run(`import { pikkuSessionlessFunc as fn } from '#pikku/function'
fn({func: (_, data, wire) => [wire.graph?.graphName, data.graph]})
fn((_, data, {graph}) => graph.branch('yes'))
fn((_, data, {graph: g}) => g.branch('no'))
fn((_, data, {graph: g}) => [g!.graphName, data.graphName])
fn((_, data, {graph}) => graph.graphName)
fn((_, data, wire) => wire.graph!.graphName)
const other = (_, data, wire) => wire.graph`)
  assert.ok(result.includes('[wire.flow?.flowName, data.graph]'))
  assert.ok(result.includes("{flow: graph}) => graph.branch('yes')"))
  assert.ok(result.includes("{flow: g}) => g.branch('no')"))
  assert.ok(result.includes('[g!.flowName, data.graphName]'))
  assert.ok(result.includes('=> graph.flowName'))
  assert.ok(result.includes('=> wire.flow!.flowName'))
  assert.ok(result.endsWith('=> wire.graph'))
  assert.equal(run(result), result)
})

test('leaves unrelated graph APIs and custom packages alone', () => {
  const source = `import { wireAddon } from '#pikku/addon'
import { createGraph, pikkuWorkflowGraph, ref } from './custom'
wireAddon({ name: 'graph', package: '@example/other' })
pikkuWorkflowGraph({ nodes: { calculate: 'graph:math' } })
ref('graph:sleep')`
  assert.equal(run(source), source)
})
