import { channel } from 'node:diagnostics_channel'
import { ExportResultCode } from '@opentelemetry/core'
import { JsonTraceSerializer } from '@opentelemetry/otlp-transformer'
import {
  SimpleSpanProcessor,
  type SpanExporter,
} from '@opentelemetry/sdk-trace'
import { createTraceProvider, HttpOutcomes } from './otlp-tracer.js'
import type { Tracer } from '@pikku/core/trace'

const outcomes = new HttpOutcomes()
const diagnostics = channel('pikku.otlp.traces')

/** Workers have no reliable background flush interval. Hand off this invocation's span synchronously. */
export function createWorkerTracer(
  publish: (body: Uint8Array) => void | Promise<void> = (body) =>
    diagnostics.publish(body)
): Tracer {
  const exporter: SpanExporter = {
    export(spans, done) {
      const success = () => done({ code: ExportResultCode.SUCCESS })
      const failure = (error: unknown) =>
        done({
          code: ExportResultCode.FAILED,
          error:
            error instanceof Error ? error : new Error('Trace delivery failed'),
        })
      try {
        const body = JsonTraceSerializer.serializeRequest(spans)
        if (!body) return failure(new Error('Trace serialization failed'))
        const delivery = publish(body)
        if (delivery) delivery.then(success, failure)
        else success()
      } catch (error) {
        failure(error)
      }
    },
    async shutdown() {},
  }
  return createTraceProvider(
    {
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    },
    undefined,
    outcomes
  ).tracer
}
