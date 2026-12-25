import assert from 'node:assert/strict'
import { test } from 'node:test'
// @snippet start checkTest
import { projectMeta, runCheck } from '#pikku/check'
import { paymentsAreHeard } from './payments.check.js'

const found = await runCheck(paymentsAreHeard, {
  meta: projectMeta({
    functions: { buy: { invokes: ['stripe:paymentIntentCreate'] } },
  }),
  files: {
    root: '',
    exists: () => false,
    read: async () => undefined,
    find: async () => [],
  },
  config: {},
  logger: console,
})
// @snippet end checkTest

test('a shop that charges cards must hear about payments', () => {
  assert.deepEqual(
    found.map((finding) => finding.id),
    ['payment-unheard']
  )
})
