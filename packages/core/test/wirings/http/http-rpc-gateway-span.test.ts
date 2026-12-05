import { test, describe, beforeEach } from 'node:test'
import * as assert from 'node:assert/strict'
import { fetch, wireHTTP } from '../../../src/wirings/http/http-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addFunction } from '../../../src/function/function-runner.js'
import { httpRouter } from '../../../src/wirings/http/routers/http-router.js'
import { RecordingTracer } from '../../support/recording-tracer.js'

const tracer = new RecordingTracer()

const meta = (id: string) => {
  pikkuState(null, 'function', 'meta')[id] = {
    pikkuFuncId: id,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
}

describe('the span of a call through the public RPC route', () => {
  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
    tracer.spans.length = 0
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      tracer,
    } as any)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({}),
    } as any)
    const gateway = async () => ({})
    meta('rpcCaller')
    pikkuState(null, 'http', 'meta')['post']['/rpc/:rpcName'] = {
      pikkuFuncId: 'rpcCaller',
      route: '/rpc/:rpcName',
      method: 'post',
    } as any
    addFunction('rpcCaller', { func: gateway })
    wireHTTP({
      route: '/rpc/:rpcName',
      method: 'post',
      auth: false,
      func: { func: gateway } as any,
    })
    meta('probeEcho')
    addFunction('probeEcho', { func: async () => ({}) })
    httpRouter.initialize()
  })

  const call = (name: string) =>
    fetch(
      new Request(`http://localhost/rpc/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
    )

  test('is recorded for the function it dispatches to, so analytics count that function', async () => {
    await call('probeEcho')
    const [span] = tracer.spans
    assert.equal(span!.name, 'probeEcho')
    assert.equal(span!.attributes['pikku.function.id'], 'probeEcho')
    assert.equal(span!.attributes['pikku.wire.type'], 'http')
    assert.equal(span!.attributes['http.route'], 'post:/rpc/:rpcName')
  })

  test('keeps the gateway for a name that is not a function, so a made-up name opens no new function to count', async () => {
    await call('nothingByThatName')
    const [span] = tracer.spans
    assert.equal(span!.attributes['pikku.function.id'], 'rpcCaller')
  })
})
