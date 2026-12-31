import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serializeFunctionTypes } from '../../../../src/functions/wirings/functions/serialize-function-types.js'

const emitted = serializeFunctionTypes(
  '',
  'Session',
  '',
  'SingletonServices',
  '',
  'Services',
  '',
  '',
  '',
  './pikku-auth-types.gen.js',
  undefined,
  undefined,
  undefined,
  undefined,
  './pikku-middleware-types.gen.js'
)
const start = emitted.indexOf('export const ref = <Name')
const ref = emitted.slice(start, emitted.indexOf('\n}\n', start) + 3)

/** `ref` as it is emitted, beside the two types it uses from the rest of the project. */
const MODULE = `
export type FlattenedRPCMap = {
  refundOrder: { input: { orderId: string }; output: null }
  closeShop: { input: null; output: null }
}
export type PikkuFunctionConfig<In, Out, _Wire> = {
  func: (services: any, data: In, wire: any) => Promise<Out>
}
${ref}`

const typeErrors = (consumer: string): string[] => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-ref-'))
  try {
    writeFileSync(join(dir, 'function.ts'), MODULE)
    const file = join(dir, 'fixture.ts')
    writeFileSync(file, consumer)
    const program = ts.createProgram([file], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
    })
    return ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('ref', () => {
  test('carries its name, and still calls that function', async () => {
    const { outputText } = ts.transpileModule(MODULE, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
      },
    })
    const module = await import(
      `data:text/javascript,${encodeURIComponent(outputText)}`
    )
    const refund = module.ref('refundOrder')
    assert.equal(refund.rpcName, 'refundOrder')

    const calls: unknown[] = []
    const rpc = {
      invoke: async (...call: unknown[]) => {
        calls.push(call)
        return 'done'
      },
    }
    assert.equal(await refund.func({}, { orderId: '7' }, { rpc }), 'done')
    assert.deepEqual(calls, [['refundOrder', { orderId: '7' }]])
  })

  test('is still a function config, and its name is typed as the one given', () => {
    assert.deepEqual(
      typeErrors(`
import { ref, type PikkuFunctionConfig } from './function.js'

export const config: PikkuFunctionConfig<{ orderId: string }, null, 'rpc'> = ref('refundOrder')
export const name: 'refundOrder' = ref('refundOrder').rpcName
`),
      []
    )
    const errors = typeErrors(`
import { ref } from './function.js'

export const name: 'refundOrder' = ref('closeShop').rpcName
`)
    assert.equal(errors.length, 1)
    assert.match(errors[0]!, /closeShop/)
  })
})
