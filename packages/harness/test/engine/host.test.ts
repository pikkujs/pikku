import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { pikkuState } from '@pikku/core/state'
import { harnessRunExtension } from '../../src/engine/host.js'
import { registerHarnessWorkflow } from './harness-host.js'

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

describe('a harness workflow on a service with no harness extension', () => {
  test('fails saying the wire does not have runHarness, and the run ends failed', async () => {
    const service = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      workflowService: service,
    } as never)
    registerHarnessWorkflow('unhosted', 'build')
    let runId = ''
    await assert.rejects(
      service.startWorkflow(
        'unhosted',
        {},
        { type: 'harness-run' },
        undefined as never,
        { inline: true, onRunCreated: (id) => void (runId = id) }
      ),
      /calls the wire method 'runHarness'.*which this run's wire does not have/
    )
    assert.equal((await service.getRun(runId))?.status, 'failed')
  })
})
