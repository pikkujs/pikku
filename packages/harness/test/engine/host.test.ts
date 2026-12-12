import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { harnessRunExtension } from '../../src/engine/host.js'

const engine = {
  verifyStepName: () => {},
  inlineStep: async () => undefined,
} as never

const decorate = (workflowMeta: object | null) => {
  const wire: Record<string, unknown> = {}
  const declaration = harnessRunExtension(() => {
    throw new Error('no run starts here')
  })(engine).decorateWorkflowWire(wire as never, {
    name: 'flow',
    runId: 'run-1',
    rpcService: {},
    workflowMeta,
  })
  return { wire, declaration }
}

describe('the harness run extension', () => {
  test('gives runHarness to a workflow whose graph calls it', () => {
    const { wire, declaration } = decorate({
      source: 'dsl',
      wireMethods: ['runHarness'],
    })
    assert.deepEqual(declaration, { methods: ['runHarness'] })
    assert.equal(typeof wire.runHarness, 'function')
  })

  test('leaves every other workflow and scenario alone', () => {
    for (const meta of [
      null,
      { source: 'dsl' },
      { source: 'scenario', wireMethods: ['given', 'when'] },
    ]) {
      const { wire, declaration } = decorate(meta)
      assert.equal(declaration, undefined)
      assert.equal('runHarness' in wire, false)
    }
  })
})
