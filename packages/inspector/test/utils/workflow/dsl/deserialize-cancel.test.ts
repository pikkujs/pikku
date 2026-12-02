import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { deserializeDslWorkflow } from '../../../../src/utils/workflow/dsl/deserialize-dsl-workflow.js'

const REASON = `the order's "hold" \\ ran out\nof time`

const GRAPH: any = {
  name: 'cancellingWorkflow',
  pikkuFuncId: 'cancellingWorkflow',
  source: 'dsl',
  entryNodeIds: ['stop'],
  nodes: { stop: { nodeId: 'stop', flow: 'cancel', reason: REASON } },
}

const TYPES = `
export declare class WorkflowCancelledException extends Error {
  constructor(runId: string, reason?: string)
}
export declare function pikkuWorkflowFunc(
  func: (
    services: {},
    data: unknown,
    wire: { workflow: { runId: string } }
  ) => Promise<unknown>
): unknown
`

const diagnosticsOf = (source: string): string[] => {
  const dir = dirname(fileURLToPath(import.meta.url))
  const files: Record<string, string> = {
    [join(dir, '__rebuilt__.ts')]: source,
    [join(dir, '__rebuilt-types__.ts')]: TYPES,
  }
  const options: ts.CompilerOptions = {
    strict: true,
    noImplicitAny: false,
    noEmit: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  }
  const host = ts.createCompilerHost(options)
  const { fileExists, readFile } = host
  host.fileExists = (name) => name in files || fileExists.call(host, name)
  host.readFile = (name) => files[name] ?? readFile.call(host, name)
  const program = ts.createProgram(Object.keys(files), options, host)
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

describe('deserializeDslWorkflow: a cancel step', () => {
  const source = deserializeDslWorkflow(GRAPH, {
    pikkuImportPath: './__rebuilt-types__.js',
  })

  test('type checks', () => {
    assert.deepEqual(diagnosticsOf(source), [])
  })

  test('cancels its own run with the reason it was built from', async () => {
    class Cancelled extends Error {
      constructor(
        readonly runId: string,
        readonly reason?: string
      ) {
        super(reason)
      }
    }
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    })
    const exports: Record<string, any> = {}
    new Function('require', 'exports', outputText)(
      () => ({
        pikkuWorkflowFunc: (func: unknown) => func,
        WorkflowCancelledException: Cancelled,
      }),
      exports
    )

    await assert.rejects(
      exports.cancellingWorkflow({}, {}, { workflow: { runId: 'run-1' } }),
      { runId: 'run-1', reason: REASON }
    )
  })
})
