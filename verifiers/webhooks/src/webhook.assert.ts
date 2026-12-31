import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, beforeEach, describe, test } from 'node:test'

import '../.pikku/pikku-bootstrap.gen.js'
import {
  LocalVariablesService,
  PIKKU_OUTGOING_WEBHOOK_QUEUE_NAME,
  type WebhookJobData,
  type WebhookService,
} from '@pikku/core/services'
import type { InMemoryQueueService } from '@pikku/core/services/in-memory-queue'
import { createConfig, createSingletonServices } from './services.js'
import { startMockReceiver, type MockReceiver } from './mock-receiver.js'

const SIGNING_KEY = 'verifier-signing-key'

let webhookService: WebhookService
let queueService: InMemoryQueueService
let receiver: MockReceiver
let config: Awaited<ReturnType<typeof createConfig>>

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number = 5000
): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for webhook delivery')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 250))

// The in-memory queue starts a job after a random 100-300ms, so a fixed pause
// cannot tell "refused" from "not run yet": wait until nothing is queued.
async function drainQueue(): Promise<void> {
  const start = Date.now()
  for (;;) {
    const { counts } = await queueService.inspect('pikku-outgoing-webhooks')
    if (counts.waiting + counts.active + counts.delayed === 0) return
    if (Date.now() - start > 10_000) {
      throw new Error('Timed out waiting for the webhook queue to drain')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

before(async () => {
  new LocalVariablesService().set('WEBHOOK_SIGNING_KEY', SIGNING_KEY)
  config = await createConfig()
  const singletonServices = await createSingletonServices(config)
  assert.ok(
    singletonServices.webhookService,
    'webhookService must be registered as a singleton service'
  )
  webhookService = singletonServices.webhookService
  queueService = singletonServices.queueService as InMemoryQueueService
  receiver = await startMockReceiver()
})

after(async () => {
  await receiver.stop()
})

beforeEach(() => {
  receiver.received.length = 0
})

describe('outgoing webhook delivery (scaffolded pikku-outgoing-webhooks queue worker)', () => {
  test('delivers a POST with the payload and a valid signature', async () => {
    receiver.respondWith([200])

    await webhookService.send({
      url: receiver.url,
      event: 'user.created',
      data: { id: 'u1', name: 'Ada' },
    })

    await waitFor(() => receiver.received.length === 1)
    const request = receiver.received[0]!
    assert.equal(request.method, 'POST')
    assert.deepEqual(JSON.parse(request.body), { id: 'u1', name: 'Ada' })
    assert.equal(request.headers['content-type'], 'application/json')
    assert.equal(request.headers['x-pikku-event'], 'user.created')

    // config.webhook.signatureHeader — not the X-Pikku-Signature default.
    const expectedSignature =
      'sha256=' +
      createHmac('sha256', SIGNING_KEY).update(request.body).digest('hex')
    assert.equal(request.headers['x-verifier-signature'], expectedSignature)
    assert.equal(request.headers['x-pikku-signature'], undefined)
    assert.ok(
      await webhookService.verify(SIGNING_KEY, expectedSignature, request.body),
      'the receiver-side verify() accepts the signature it sent'
    )
  })

  test('a tracked delivery completes once on a worker without history storage', async () => {
    receiver.respondWith([200, 200])
    const queue = PIKKU_OUTGOING_WEBHOOK_QUEUE_NAME
    const before = await queueService.inspect(queue)
    await queueService.add<WebhookJobData>(
      queue,
      {
        url: receiver.url,
        body: JSON.stringify({ event: 'order.shipped' }),
        headers: { 'content-type': 'application/json' },
        deliveryId: 'tracked-before-restart',
      },
      { attempts: 2 }
    )
    await drainQueue()
    assert.equal(receiver.received.length, 1)
    const after = await queueService.inspect(queue)
    assert.equal(after.counts.completed, before.counts.completed + 1)
    assert.equal(after.counts.failed, before.counts.failed)
  })

  test('retries with backoff on non-2xx until the delivery succeeds', async () => {
    receiver.respondWith([500, 500, 200])

    await webhookService.send({
      url: receiver.url,
      data: { attempt: 'retry-path' },
      retries: 3,
      retryDelay: 1,
    })

    await waitFor(() => receiver.received.length === 3)
    await settle()
    assert.equal(
      receiver.received.length,
      3,
      'should stop retrying once a 2xx is returned'
    )
    const bodies = receiver.received.map((request) => JSON.parse(request.body))
    assert.deepEqual(bodies[0], bodies[2], 'payload is identical on retries')
  })

  test('allowedHosts alone does not reach a private receiver; privateHosts does', async () => {
    receiver.respondWith([200, 200])
    const webhookConfig = config.webhook!
    const privateHosts = webhookConfig.privateHosts
    webhookConfig.privateHosts = undefined
    try {
      await webhookService.send({
        url: receiver.url,
        data: { attempt: 'allowlisted-but-private' },
        retries: 0,
      })
      await drainQueue()
      assert.equal(
        receiver.received.length,
        0,
        'an allowedHosts entry must not unlock a private address'
      )
    } finally {
      webhookConfig.privateHosts = privateHosts
    }

    await webhookService.send({
      url: receiver.url,
      data: { attempt: 'private-host-granted' },
      retries: 0,
    })
    await waitFor(() => receiver.received.length === 1)
    await drainQueue()
  })

  test('stops after retries are exhausted', async () => {
    receiver.respondWith([500, 500, 500, 500])

    await webhookService.send({
      url: receiver.url,
      data: { attempt: 'exhaustion' },
      retries: 1,
      retryDelay: 1,
    })

    await waitFor(() => receiver.received.length === 2)
    await drainQueue()
    await settle()
    assert.equal(
      receiver.received.length,
      2,
      'retries: 1 means exactly two attempts'
    )
  })
})
