import { defineGraph } from '@pikku/core/graph'

export const topology = defineGraph({
  name: 'infrastructure',
  relations: { dependsOn: { from: 'service', to: 'service' } },
})
