import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'
import { pikkuSessionlessFunc, ref } from '#pikku/function'

export let executions = 0

export const checkStock = pikkuSessionlessFunc({
  description: 'Check the number of items remaining',
  func: async () => ++executions,
})

export const stockAssistant = pikkuAgent({
  name: 'stock-assistant',
  description: 'Check stock using one tool',
  goal: 'Look up the available quantity.',
  model: 'assistant',
  auth: false,
  tools: [ref('checkStock')],
})
