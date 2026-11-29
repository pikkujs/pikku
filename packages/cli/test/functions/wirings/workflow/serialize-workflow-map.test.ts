import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { serializeWorkflowMap } from '../../../../src/functions/wirings/workflow/serialize-workflow-map.js'
import type { TypesMap } from '@pikku/inspector'
import type { SerializedWorkflowGraphs } from '@pikku/inspector/workflow-graph'
import type { FunctionsMeta, Logger } from '@pikku/core/services'
import type { WorkflowsMeta } from '@pikku/core/workflow'

const logger = {
  info: () => {},
  debug: () => {},
  warn: () => {},
  error: () => {},
  critical: () => {},
} as unknown as Logger

const typesMap = {
  getTypeMeta: () => ({ uniqueName: 'unknown' }),
  customTypes: new Map(),
} as unknown as TypesMap

const parseErrors = (source: string) => {
  const file = ts.createSourceFile(
    'pikku-workflow-map.gen.d.ts',
    source,
    ts.ScriptTarget.Latest,
    true
  )
  return (file as unknown as { parseDiagnostics: ts.Diagnostic[] })
    .parseDiagnostics
}

const serializeWithNode = (nodeId: string) =>
  serializeWorkflowMap(
    logger,
    '.pikku',
    {},
    typesMap,
    {
      readsThing: { pikkuFuncName: 'readsThing', inputs: null, outputs: null },
    } as unknown as FunctionsMeta,
    {} as WorkflowsMeta,
    {
      aScenario: { nodes: { [nodeId]: { rpcName: 'readsThing' } } },
    } as unknown as SerializedWorkflowGraphs,
    '.pikku/pikku-custom-types.gen.d.ts'
  )

describe('serializeWorkflowMap', () => {
  test('emits a parseable map for an ordinary node name', () => {
    assert.deepEqual(
      parseErrors(serializeWithNode('the guest reads a credential')),
      []
    )
  })

  /**
   * A scenario step name is free-form prose written by a human, so an
   * apostrophe in it is ordinary. Interpolated into a single-quoted key it
   * terminates the string and the whole `.d.ts` stops parsing.
   */
  test('emits a parseable map for a node name containing an apostrophe', () => {
    assert.deepEqual(
      parseErrors(
        serializeWithNode("the guest reads someone else's credential")
      ),
      []
    )
  })

  test('a graph workflow is startable by name; a scenario is not', () => {
    const out = serializeWorkflowMap(
      logger,
      '.pikku',
      {},
      typesMap,
      {} as unknown as FunctionsMeta,
      {} as WorkflowsMeta,
      {
        'Gmail Ops': { source: 'graph', nodes: {} },
        aScenario: { source: 'scenario', nodes: {} },
      } as unknown as SerializedWorkflowGraphs,
      '.pikku/pikku-custom-types.gen.d.ts'
    )
    assert.deepEqual(parseErrors(out), [])
    assert.match(
      out,
      /export type GraphWorkflowIO = \{\n  readonly "Gmail Ops": WorkflowHandler<any, any>,\n\};/
    )
    assert.match(
      out,
      /export type FlattenedWorkflowMap = WorkflowMap & GraphWorkflowIO/
    )
  })
})
