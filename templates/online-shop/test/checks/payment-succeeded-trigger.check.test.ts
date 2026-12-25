import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectMeta, runCheck } from '@pikku/cli/check'
import { requirePaymentSucceededTrigger } from '../../src/checks/payment-succeeded-trigger.check.js'

const found = await runCheck(requirePaymentSucceededTrigger, {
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

test('a shop that charges cards must hear about payments', () => {
  assert.deepEqual(
    found.map((finding) => finding.id),
    ['payment-trigger-missing']
  )
})
