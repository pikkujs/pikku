/**
 * Reads what a refusal carries: a catch binding has the error's status next to
 * its name and message, and the body may serialise what it saw.
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const statusCatchWorkflow = pikkuWorkflowFunc<
  { code: number },
  { status: number; refused: boolean; seen: string }
>({
  title: 'Status Catch',
  auth: false,
  tags: ['patterns'],
  func: async (_services, data, { workflow }) => {
    let status = 0
    try {
      await workflow.do('Ask', 'refuseWithStatus', { code: data.code })
    } catch (e) {
      status = (e as { status?: number }).status ?? 0
    }
    return {
      status,
      refused: Boolean(status),
      seen: JSON.stringify({ status }),
    }
  },
})
