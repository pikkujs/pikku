import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  failedQueueRegistrations,
  registerQueueWorkers,
} from '../../../src/wirings/queue/register-queue-helper.js'
import { wireQueueWorker } from '../../../src/wirings/queue/queue-runner.js'
import { resetPikkuState, pikkuState } from '../../../src/pikku-state.js'
import type { QueueConfigMapping } from '../../../src/wirings/queue/validate-worker-config.js'

const mapping: QueueConfigMapping = {
  supported: {},
  unsupported: {},
  fallbacks: {},
}

const logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as never

const wire = (name: string) => {
  pikkuState(null, 'queue', 'meta')[name] = {
    pikkuFuncId: `queue_${name}`,
    name,
  }
  pikkuState(null, 'function', 'meta')[`queue_${name}`] = {
    pikkuFuncId: `queue_${name}`,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
    middleware: undefined,
    permissions: undefined,
  }
  wireQueueWorker({ name, func: { func: async () => {}, auth: false } })
}

describe('registerQueueWorkers', () => {
  beforeEach(() => {
    resetPikkuState()
    wire('good')
    wire('broken')
    wire('also-good')
  })

  test('registers the rest when one queue throws and reports which one', async () => {
    const registered: string[] = []
    const boom = new Error('boom')

    const result = await registerQueueWorkers(
      mapping,
      logger,
      async (queueName) => {
        if (queueName === 'broken') throw boom
        registered.push(queueName)
      }
    )

    assert.deepEqual(registered, ['good', 'also-good'])
    assert.deepEqual(Object.keys(result), ['good', 'broken', 'also-good'])
    assert.deepEqual(failedQueueRegistrations(result), [
      { queue: 'broken', error: boom },
    ])
  })

  test('reports a queue whose registration rejected with undefined', async () => {
    const result = await registerQueueWorkers(
      mapping,
      logger,
      async (queueName) => {
        if (queueName === 'broken') throw undefined
      }
    )

    assert.deepEqual(failedQueueRegistrations(result), [
      { queue: 'broken', error: undefined },
    ])
  })

  test('reports no failures when every queue registers', async () => {
    const result = await registerQueueWorkers(mapping, logger, async () => {})

    assert.deepEqual(failedQueueRegistrations(result), [])
    for (const validations of Object.values(result)) {
      for (const validation of validations) {
        assert.equal('registrationError' in validation, false)
      }
    }
  })
})
