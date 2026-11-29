import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  createPlatformServices,
  serverLifecycle,
} from '../src/platform-services.js'

const context = { requiredServices: [] }

describe('@pikku/queue-nats/platform-services', () => {
  test('without NATS_URL it returns nothing, so the in-memory services stay', async () => {
    assert.deepEqual(
      await createPlatformServices({ NATS_USER: 'u' }, {}, context),
      {}
    )
  })

  test('with NATS_URL but a missing credential it refuses before connecting', async () => {
    await assert.rejects(
      async () =>
        createPlatformServices(
          {
            NATS_URL: 'nats://127.0.0.1:1',
            NATS_USER: 'u',
            PIKKU_PROJECT: 'p',
            PIKKU_STAGE: 's',
          },
          {},
          context
        ),
      /NATS needs NATS_PASSWORD/
    )
  })

  test('the lifecycle registers the queues before start and drains them before stop', async () => {
    const calls: string[] = []
    const services = {
      logger: 'logger',
      natsLifecycle: {
        registerQueues: async (logger: unknown) =>
          void calls.push(`register:${String(logger)}`),
        drain: async () => void calls.push('drain'),
      },
    } as never
    await serverLifecycle.beforeStart!(services)
    await serverLifecycle.beforeStop!(services)
    assert.deepEqual(calls, ['register:logger', 'drain'])
  })

  test('the lifecycle does nothing when NATS was not connected', async () => {
    await serverLifecycle.beforeStart!({} as never)
    await serverLifecycle.beforeStop!({} as never)
  })
})
