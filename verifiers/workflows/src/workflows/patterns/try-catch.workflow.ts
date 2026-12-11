/**
 * Recovers from a failing charge inside a loop
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const tryCatchRecoveryWorkflow = pikkuWorkflowFunc<
  { items: { id: string }[] },
  { charged: string[]; failed: string[] }
>({
  title: 'Try Catch Recovery',
  auth: false,
  tags: ['patterns'],
  func: async (_services, data, { workflow }) => {
    const charged: string[] = []
    const failed: string[] = []

    for (const item of data.items) {
      try {
        await workflow.do(
          `Charge ${item.id}`,
          'flakyCharge',
          { id: item.id },
          { retries: 0 }
        )
        charged.push(item.id)
      } catch (e) {
        await workflow.do(`Report ${item.id}`, 'emailSend', {
          to: 'billing@example.com',
          subject: 'Charge failed',
          body: (e as Error).message,
        })
        failed.push(item.id)
      }
    }

    return { charged, failed }
  },
})
