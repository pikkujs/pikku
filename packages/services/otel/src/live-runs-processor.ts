import type { HrTime, Attributes } from '@opentelemetry/api'
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace'
import type { OtlpLiveFeed, SpanFrameStart, Attrs } from '@pikku/core/otlp/runs'

const nanos = ([seconds, ns]: HrTime) =>
  BigInt(seconds) * 1000000000n + BigInt(ns)
const kinds = ['internal', 'server', 'client', 'producer', 'consumer'] as const
const codes = ['unset', 'ok', 'error'] as const
// Only Pikku's private tracer writes here. Snapshot its filtered scalar attributes before the SDK mutates them.
const snapshot = (attributes: Attributes): Attrs => ({ ...attributes }) as Attrs

const frame = (span: ReadableSpan): SpanFrameStart => {
  const { traceId, spanId } = span.spanContext()
  return {
    traceId,
    spanId,
    parentSpanId: span.parentSpanContext?.spanId,
    name: span.name,
    kind: kinds[span.kind],
    startTimeUnixNano: nanos(span.startTime),
    attributes: snapshot(span.attributes),
  }
}

export class PikkuLiveRunsProcessor implements SpanProcessor {
  constructor(private readonly live: OtlpLiveFeed) {}
  onStart(span: ReadableSpan) {
    this.live.onStart(frame(span))
  }
  onEnd(span: ReadableSpan) {
    this.live.onEnd({
      ...frame(span),
      endTimeUnixNano: nanos(span.endTime),
      status: { code: codes[span.status.code], message: span.status.message },
      events: span.events.map((event) => ({
        name: event.name,
        timeUnixNano: nanos(event.time),
        attributes: snapshot(event.attributes ?? {}),
      })),
    })
  }
  async forceFlush() {
    this.live.flush()
  }
  async shutdown() {
    this.live.close()
  }
}
