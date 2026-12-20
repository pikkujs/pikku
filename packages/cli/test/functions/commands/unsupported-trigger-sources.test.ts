import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { unsupportedTriggerSourcesWarning } from '../../../src/functions/commands/deploy-backends.js'

const consumer = { name: 'orders', pikkuFuncId: 'onOrder' } as never

describe('unsupportedTriggerSourcesWarning', () => {
  test('a trigger source with a consumer is named for a serverless target', () => {
    const warning = unsupportedTriggerSourcesWarning(
      { name: 'cloudflare' },
      {
        meta: { orders: consumer },
        sourceMeta: { orders: { name: 'orders', pikkuFuncId: 'ordersSource' } },
      }
    )
    assert.match(
      warning ?? '',
      /wireTriggerSource does not run on serverless targets/
    )
    assert.match(warning ?? '', /'orders'/)
    assert.match(warning ?? '', /wireTriggerWebhookSource/)
    assert.match(warning ?? '', /scheduled task/)
  })

  test('a source whose function is not a named function still counts', () => {
    assert.match(
      unsupportedTriggerSourcesWarning(
        { name: 'cloudflare' },
        {
          meta: { orders: consumer },
          sourceMeta: {},
          listenerSources: ['orders'],
        }
      ) ?? '',
      /'orders'/
    )
  })

  test('a source nothing consumes is not reported', () => {
    assert.equal(
      unsupportedTriggerSourcesWarning(
        { name: 'cloudflare' },
        {
          meta: {},
          sourceMeta: { orders: { name: 'orders', pikkuFuncId: 'f' } },
        }
      ),
      undefined
    )
  })

  test('a webhook source is not a trigger source and is not reported', () => {
    assert.equal(
      unsupportedTriggerSourcesWarning(
        { name: 'cloudflare' },
        { meta: { 'stripe:paid': consumer }, sourceMeta: {} }
      ),
      undefined
    )
  })

  test('a provider with a trigger worker has nothing to warn about', () => {
    assert.equal(
      unsupportedTriggerSourcesWarning(
        { name: 'standalone' },
        {
          meta: { orders: consumer },
          sourceMeta: { orders: { name: 'orders', pikkuFuncId: 'f' } },
        }
      ),
      undefined
    )
  })
})
