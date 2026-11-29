import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { serializeWorkflowTypes } from '../../../../src/functions/wirings/workflow/serialize-workflow-types.js'

describe('serializeWorkflowTypes', () => {
  const emit = () =>
    serializeWorkflowTypes(
      './pikku-function-types.gen.js',
      './pikku-middleware-types.gen.js',
      './pikku-auth-types.gen.js',
      './pikku-rpc-map.gen.js',
      './pikku-workflow-map.gen.js',
      './pikku-agent-map.gen.js',
      './pikku-scopes.gen.js'
    )

  test('imports the agent map so agent names are known to the graph', () => {
    const result = emit()
    assert.match(
      result,
      /import type \{ AgentMap as FlattenedAgentMap \} from '\.\/pikku-agent-map\.gen\.js'/
    )
  })

  test('pikkuWorkflowGraph node funcs admit RPC, workflow and agent names', () => {
    const result = emit()
    assert.match(result, /keyof FlattenedRPCMap & string/)
    assert.match(result, /keyof FlattenedWorkflowMap & string/)
    assert.match(result, /keyof FlattenedAgentMap & string/)
  })

  test('a graph node can declare a forEach source and a fanout mode', () => {
    const result = emit()
    assert.match(result, /forEach\?: ForEachConfig<FuncMap>/)
    assert.match(result, /mode\?: 'parallel' \| 'sequential'/)
  })

  test('$item is appended after template so neither existing input shape shifts', () => {
    const result = emit()
    assert.match(
      result,
      /\(ref: RefFunction<FuncMap>, template: TemplateFunction, \$item: ItemFunction\)/
    )
  })

  test('ref() resolves output keys for an agent-name node', () => {
    const result = emit()
    assert.match(
      result,
      /keyof FlattenedAgentMap\[FuncMap\[N\]\]\['output'\] & string/
    )
  })

  // A project that only ships workflows should not carry the scenario surface:
  // scenarios are a testing primitive and get their own barrel.
  test('the scenario surface is not in the workflow barrel', () => {
    const result = emit()
    for (const name of [
      'pikkuScenario',
      'pikkuScenarioStep',
      'pikkuScenarioHook',
      'pikkuFeature',
      'TypedScenario',
      'TypedVirtualUsers',
    ]) {
      assert.doesNotMatch(
        result,
        new RegExp(`\\b${name}\\b`),
        `expected '${name}' to live in the scenario barrel`
      )
    }
  })

  test('TypedWorkflow stays exported for the scenario barrel to extend', () => {
    assert.match(
      emit(),
      /export interface TypedWorkflow extends PikkuWorkflowWire/
    )
  })

  test('a graph node routes by named branch, as core accepts', () => {
    const result = emit()
    assert.match(
      result,
      /type NextConfig<NodeIds extends string> =\s*\| NodeIds\s*\| NodeIds\[\]\s*\| Record<string, NodeIds \| NodeIds\[\]>/
    )
    assert.doesNotMatch(result, /then: NodeIds/)
  })
})
