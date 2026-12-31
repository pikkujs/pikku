/**
 * Waits on a check until it reports a placement
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const waitForPlacementWorkflow = pikkuWorkflowFunc<
  { key: string },
  { hostId: string; attempts: number }
>({
  title: 'Wait For Placement',
  auth: false,
  tags: ['patterns'],
  func: async (_services, data, { workflow }) => {
    const w = await workflow.waitFor('Wait for placement', {
      check: 'checkPlacement',
      input: { key: data.key },
      until: (r) => r.placed,
      every: '5ms',
      timeout: '1s',
    })

    if (w.timedOut) {
      throw new Error('No placement before the timeout')
    }

    return { hostId: w.result.hostId, attempts: w.attempts }
  },
})
