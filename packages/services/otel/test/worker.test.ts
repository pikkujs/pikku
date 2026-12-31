import { test } from 'node:test'
import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { createTrace } from '@pikku/core/trace'
import { createWorkerTracer } from '../src/worker.js'

test('Workers publish OTLP at completion and preserve trace identity, redaction and outcome ordering', () => {
  const traces = channel('pikku.otlp.traces')
  const received: Uint8Array[] = []
  const capture = (bytes: unknown) => {
    assert.ok(bytes instanceof Uint8Array)
    received.push(bytes)
  }
  traces.subscribe(capture)
  try {
    const tracer = createWorkerTracer()
    const ctx = createTrace()
    const root = tracer.startSpan('checkout', ctx, {
      kind: 'server',
      attributes: {
        'pikku.trace.root': true,
        'pikku.wire.type': 'http',
        'pikku.user.id': 'before',
        'private.value': 'secret',
      },
    })
    root.removeAttribute!('pikku.user.id')
    const child = tracer.startSpan(
      'check',
      { ...createTrace(ctx.traceId), parentSpanId: ctx.spanId },
      { kind: 'client' }
    )
    child.end({ code: 'ok' })
    assert.equal(received.length, 1)
    root.setAttribute('http.response.status_code', 500)
    root.end({ code: 'error', error: new Error('failed') })
    root.end()
    tracer
      .startSpan('next', createTrace(), {
        attributes: { 'pikku.trace.root': true, 'pikku.wire.type': 'http' },
      })
      .end()
    assert.equal(received.length, 3)
    const [nested, ended, next] = received.map(
      (bytes) =>
        JSON.parse(new TextDecoder().decode(bytes)).resourceSpans[0]
          .scopeSpans[0].spans[0]
    )
    assert.equal(nested.parentSpanId, ctx.spanId)
    assert.equal(ended.traceId, ctx.traceId)
    assert.equal(ended.spanId, ctx.spanId)
    assert.equal(ended.status.code, 2)
    assert.doesNotMatch(JSON.stringify(ended), /secret|before/)
    const attr = (span: typeof ended, key: string) =>
      span.attributes.find((a: { key: string }) => a.key === key)?.value
    assert.equal(attr(ended, 'http.response.status_code').intValue, 500)
    assert.equal(attr(nested, 'pikku.outcome.sequence'), undefined)
    assert.deepEqual(
      attr(ended, 'pikku.outcome.producer'),
      attr(next, 'pikku.outcome.producer')
    )
    assert.equal(
      attr(next, 'pikku.outcome.sequence').intValue,
      attr(ended, 'pikku.outcome.sequence').intValue + 1
    )
  } finally {
    traces.unsubscribe(capture)
  }
})
