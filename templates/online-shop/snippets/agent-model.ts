// @snippet start defineModel
import { defineModel } from '#pikku/agent'

export const reasoning = defineModel({
  name: 'Reasoning',
  description: 'Plan an order lookup and call the relevant tools.',
  capabilities: ['tools', 'stream'],
})
// @snippet end defineModel
