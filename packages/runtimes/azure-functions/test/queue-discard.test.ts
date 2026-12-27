import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { pikkuState, setSingletonServices } from '@pikku/core/state'
import { wireQueueWorker } from '@pikku/core/queue'

import { createAzureHandler } from '../src/handler-factories.js'

const logger = { info() {}, warn() {}, error() {}, debug() {} }

const register = (queueName: string, func: any) => {
  const funcId = `queue_${queueName}`
  pikkuState(null, 'queue', 'meta')[queueName] = {
    pikkuFuncId: funcId,
    name: queueName,
  } as any
  pikkuState(null, 'function', 'meta')[funcId] = {
    pikkuFuncId: funcId,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  wireQueueWorker({ name: queueName, func: { func, auth: false } } as any)
}

const handler = () =>
  (
    createAzureHandler(
      {
        createConfig: async () => ({}),
        createSingletonServices: async () => {
          setSingletonServices({ logger } as any)
          return { logger } as any
        },
      } as any,
      ['queue']
    ) as { queue: (item: unknown, context: any) => Promise<void> }
  ).queue

const context = { invocationId: 'i1', triggerMetadata: {} }

describe('azure queue trigger', () => {
  test('a discarded job returns, so the message is not redelivered', async () => {
    register('azure-discard', async (_s: any, _d: any, wire: any) => {
      await wire.queue.discard('run settled')
    })
    await handler()({ queueName: 'azure-discard', data: {} }, context)
  })

  test('an ordinary failure still throws, so the message is redelivered', async () => {
    register('azure-fail', async () => {
      throw new Error('boom')
    })
    await assert.rejects(
      () => handler()({ queueName: 'azure-fail', data: {} }, context),
      /boom/
    )
  })
})
