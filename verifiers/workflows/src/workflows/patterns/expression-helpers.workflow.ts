/**
 * Computes a summary with a ternary, reduce and map, then sends it
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const expressionHelpersWorkflow = pikkuWorkflowFunc<
  {
    owner: string
    vip: boolean
    lines: Array<{ sku: string; price: number; qty: number }>
  },
  { total: number; tier: string; skus: string[] }
>({
  title: 'Expression Helpers',
  tags: ['patterns'],
  auth: false,
  func: async (_services, data, { workflow }) => {
    const total = data.lines.reduce((sum, l) => sum + l.price * l.qty, 0)
    const tier = data.vip ? 'gold' : total > 100 ? 'silver' : 'bronze'
    const skus = data.lines.map((l) => l.sku.toUpperCase())

    await workflow.do('Send summary', 'emailSend', {
      to: data.owner,
      subject: `Order total ${total.toFixed(2)} (${tier})`,
      body: skus.length > 0 ? skus.join(', ') : 'no lines',
    })

    return { total, tier, skus }
  },
})
