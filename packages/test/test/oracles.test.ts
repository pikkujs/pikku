import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createTrace } from '@pikku/core/trace'
import type { FinishedSpan, Tracer } from '@pikku/core/trace'
import { createRuntimeTelemetry } from '@pikku/otel'
import { createSecretValue } from '@pikku/core/classification'
import { SignedQueueService, type QueueService } from '@pikku/core/queue'
import type { Logger, SecretService } from '@pikku/core/services'
import { RecordingTracer } from '../src/recording-tracer.js'
import {
  QUEUE_IDENTITY_SECRET_NAME,
  SPAN_LIMITS,
  signQueueIdentity,
  stableStringify,
} from '../src/oracles.js'

/**
 * The copies in `src/oracles.ts` stand in for core internals. These tests drive
 * core's real tracer and queue service with the same inputs and require the same
 * answers, so a change in core fails here rather than silently loosening a suite.
 */
describe('the span oracle matches core’s tracer', () => {
  const drive = (tracer: Tracer) => {
    const context = createTrace()
    const attributes: Record<string, string | number> = {
      ['db.' + 'k'.repeat(SPAN_LIMITS.keyLength - 3)]: 'kept at the key limit',
      ['k'.repeat(SPAN_LIMITS.keyLength + 1)]: 'dropped: key too long',
      'db.long': 'x'.repeat(SPAN_LIMITS.stringLength + 500),
    }
    for (let i = 0; i < SPAN_LIMITS.attributes + 10; i++) {
      attributes[`db.attr.${i}`] = i
    }
    const span = tracer.startSpan('fn', context, {
      kind: 'server',
      attributes,
    })
    for (let i = 0; i < SPAN_LIMITS.events + 5; i++) {
      span.addEvent(`event.${i}`, { n: i })
    }
    span.end({
      code: 'error',
      error: Object.assign(new Error('m'.repeat(1000)), {
        name: 'N'.repeat(300),
      }),
    })
  }

  const finished = async (): Promise<[FinishedSpan, FinishedSpan]> => {
    const recording = new RecordingTracer()
    drive(recording)

    const exported: FinishedSpan[] = []
    const telemetry = createRuntimeTelemetry(
      {},
      {
        logger: { info() {}, warn() {}, error() {}, debug() {}, setLevel() {} },
        serviceName: 'test',
        spanProcessors: [
          {
            onStart() {},
            async shutdown() {},
            async forceFlush() {},
            onEnd(span) {
              exported.push({
                attributes: span.attributes,
                events: span.events,
                status: {
                  code: span.status.code === 2 ? 'error' : 'unset',
                  message: span.status.message,
                },
              } as FinishedSpan)
            },
          },
        ],
      }
    )
    drive(telemetry.tracer)
    await telemetry.close()
    return [recording.spans[0]!, exported[0]!]
  }

  test('bounds attributes, strings, events and the error message identically', async () => {
    const [ours, theirs] = await finished()
    assert.deepEqual(ours.attributes, theirs.attributes)
    assert.equal(ours.events?.length, theirs.events?.length)
    assert.equal(ours.events?.length, SPAN_LIMITS.events)
    assert.deepEqual(ours.status, theirs.status)
    assert.equal(Object.keys(ours.attributes).length, SPAN_LIMITS.attributes)
  })
})

describe('the queue identity oracle matches core’s signer', () => {
  const SECRET = 'a'.repeat(48)

  test('signs the same token core’s SignedQueueService attaches, whatever the key order', async () => {
    const sent: unknown[] = []
    const inner = {
      supportsResults: false,
      add: async (_name: string, _data: unknown, options: any) => {
        sent.push(options.pikkuUserId)
        return 'job-1'
      },
    } as unknown as QueueService
    const secrets = {
      getSecret: async (name: string) =>
        name === QUEUE_IDENTITY_SECRET_NAME
          ? createSecretValue(SECRET)
          : undefined,
    } as unknown as SecretService
    const logger = {
      warn() {},
      info() {},
      error() {},
      debug() {},
    } as unknown as Logger

    await new SignedQueueService(inner, secrets, logger).add(
      'q',
      { b: 2, a: { d: 4, c: 3 } },
      { pikkuUserId: 'user-1' }
    )

    assert.equal(
      await signQueueIdentity(SECRET, 'user-1', {
        queueName: 'q',
        data: { a: { c: 3, d: 4 }, b: 2 },
      }),
      sent[0]
    )
  })
})

describe('stableStringify', () => {
  test('sorts keys, honours toJSON and omits what JSON cannot hold', () => {
    assert.equal(
      stableStringify({ b: 1, a: [{ z: undefined, y: 2 }, undefined], 2: 'x' }),
      '{"2":"x","a":[{"y":2},null],"b":1}'
    )
    assert.equal(
      stableStringify({ d: { toJSON: () => ({ q: 1, p: 2 }) } }),
      '{"d":{"p":2,"q":1}}'
    )
    assert.equal(stableStringify(undefined), undefined)
  })
})
