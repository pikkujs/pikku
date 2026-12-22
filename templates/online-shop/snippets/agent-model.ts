// @snippet start defineModel
import { defineModel } from '#pikku/agent'

export const reasoning = defineModel({
  name: 'Reasoning',
  description: 'Plan an order lookup and call the relevant tools.',
  capabilities: ['tools', 'stream'],
})
// @snippet end defineModel

// @snippet start getModelDefinitions
import { getModelDefinitions } from '#pikku/agent'

export const modelsWithTools = () =>
  Object.entries(getModelDefinitions())
    .filter(([, model]) => model.capabilities?.includes('tools'))
    .map(([alias, model]) => ({ alias, name: model.name }))
// @snippet end getModelDefinitions
