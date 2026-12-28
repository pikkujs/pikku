import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { CoreUserSession, PikkuWire } from '../../src/types/core.types.js'
import type {
  AnalyticsRecord,
  AnalyticsService,
} from '../../src/analytics/analytics.types.js'
import {
  createInvocationAnalytics,
  flattenAnalyticsEvent,
} from '../../src/analytics/analytics.js'

const makeWire = (session?: CoreUserSession) =>
  ({
    session,
    traceId: 'trace-1',
    functionId: 'completeCheckout',
    wireType: 'http',
    pikkuUserId: 'pikku-1',
  }) as unknown as PikkuWire<any, any, any, CoreUserSession>

const recordingService = () => {
  const batches: AnalyticsRecord[][] = []
  const service: AnalyticsService = {
    async write(batch) {
      batches.push(batch)
    },
  }
  return { service, batches }
}

describe('flattenAnalyticsEvent', () => {
  it('splits the discriminator off the props', () => {
    assert.deepEqual(
      flattenAnalyticsEvent({
        name: 'checkout_completed',
        amount: 12,
        currency: 'EUR',
      }),
      { name: 'checkout_completed', props: { amount: 12, currency: 'EUR' } }
    )
  })

  it('omits `at` entirely when the client sent none', () => {
    // Not `at: undefined` — a service that stores props verbatim would then
    // write an explicit null timestamp and lose "the client never said".
    assert.equal('at' in flattenAnalyticsEvent({ name: 'signed_up' }), false)
  })

  it('keeps an event with no props as an empty object, not undefined', () => {
    assert.deepEqual(flattenAnalyticsEvent({ name: 'signed_up' }).props, {})
  })
})

describe('createInvocationAnalytics', () => {
  it('buffers until flushed, then writes the batch once', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(service, makeWire())

    await analytics.record({ name: 'page_viewed', path: '/todos' })
    await analytics.record({ name: 'todo_created', priority: 'low' })
    assert.equal(batches.length, 0)

    await analytics.flush()
    assert.equal(batches.length, 1)
    assert.deepEqual(
      batches[0]!.map((event) => event.name),
      ['page_viewed', 'todo_created']
    )
  })

  it('continues recording after flush but seals the log as soon as close starts', async () => {
    const { service, batches } = recordingService()
    let resolved = 0
    const analytics = createInvocationAnalytics(
      service,
      makeWire(),
      undefined,
      () => {
        resolved++
        return {}
      }
    )
    await analytics.record({ name: 'first' })
    await analytics.flush()
    await analytics.record({ name: 'second' })
    const closing = analytics.close()
    await analytics.record({ name: 'during_close' })
    await closing
    await analytics.record({ name: 'after_close' })
    await analytics.flush()
    await analytics.close()

    assert.deepEqual(
      batches.map((batch) => batch.map((record) => record.name)),
      [['first'], ['second']]
    )
    assert.equal(resolved, 2)
  })

  it('stamps identity, trace and wire fields from the invocation', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(
      service,
      makeWire({ userId: 'user-1', orgId: 'org-1' } as CoreUserSession)
    )

    await analytics.record({ name: 'checkout_completed', amount: 12 })
    await analytics.close()

    const event = batches[0]![0]!
    assert.deepEqual(event.userIdentity, {
      userId: 'user-1',
      orgId: 'org-1',
      pikkuUserId: 'pikku-1',
    })
    assert.equal(event.traceId, 'trace-1')
    assert.equal(event.functionId, 'completeCheckout')
    assert.equal(event.wireType, 'http')
    assert.deepEqual(event.props, { amount: 12 })
  })

  it('records an unauthenticated caller as nobody', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(service, makeWire())

    await analytics.record({ name: 'page_viewed', path: '/' })
    await analytics.close()

    assert.equal(batches[0]![0]!.userIdentity.userId, null)
  })

  it('marks a relayed event as client-sourced and keeps its clock', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(service, makeWire())

    await analytics.record({ name: 'page_viewed', path: '/' }, { at: 1700 })
    await analytics.close()

    assert.equal(batches[0]![0]!.source, 'client')
    assert.equal(batches[0]![0]!.at, 1700)
  })

  it('marks an event a function recorded as server-sourced', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(service, makeWire())

    await analytics.record({ name: 'checkout_completed', amount: 1 })
    await analytics.close()

    assert.equal(batches[0]![0]!.source, 'server')
    assert.equal('at' in batches[0]![0]!, false)
  })

  it('warns rather than throws when the destination fails', async () => {
    const warnings: unknown[] = []
    const analytics = createInvocationAnalytics(
      {
        async write() {
          throw new Error('destination down')
        },
      },
      makeWire(),
      { warn: (message: any) => warnings.push(message) } as any
    )

    await analytics.record({ name: 'page_viewed' })
    await analytics.close()

    assert.equal(warnings.length, 1)
  })

  it('flushes nothing when nothing was recorded', async () => {
    const { service, batches } = recordingService()
    const analytics = createInvocationAnalytics(service, makeWire())

    await analytics.close()

    assert.equal(batches.length, 0)
  })
})
