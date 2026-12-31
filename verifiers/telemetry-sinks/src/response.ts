import { z } from 'zod'
import { wireTrigger, wireTriggerSource } from '#pikku/trigger'
import { pikkuSessionlessFunc } from '#pikku/function'
import { pikkuWorkflowFunc } from '#pikku/workflow'
import { incidentEvents } from './scaffold/incidents/incidents.gen.js'

export const assignment = z.object({ assignmentId: z.string() })
export const reviewed = z.object({ incidentId: z.string() })

export const reviewCheckoutIncident = pikkuSessionlessFunc({
  input: assignment,
  output: reviewed,
  func: async ({ incidentHost }, { assignmentId }) => {
    const event = await incidentHost!.assignment(
      'checkout-review',
      assignmentId
    )
    return { incidentId: event.aggregateId }
  },
})

export const checkoutReview = pikkuWorkflowFunc({
  auth: false,
  input: assignment,
  output: reviewed,
  func: async (_, data, { workflow }) => {
    const result = await workflow.do(
      'Review checkout incident',
      'reviewCheckoutIncident',
      {
        assignmentId: data.assignmentId,
      }
    )
    return result
  },
})

export const onCheckoutIncident = pikkuSessionlessFunc({
  input: assignment,
  func: async ({ incidentHost }, { assignmentId }, { rpc }) => {
    await incidentHost!.handoff(
      'checkout-review',
      assignmentId,
      (input, options) => rpc.startWorkflow('checkoutReview', input, options)
    )
  },
})

wireTriggerSource({
  name: 'checkout-review',
  func: incidentEvents,
  input: { event: 'incident.declared', type: 'runtime.degraded' },
})
wireTrigger({ name: 'checkout-review', func: onCheckoutIncident })
