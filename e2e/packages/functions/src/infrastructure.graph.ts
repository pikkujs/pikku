import { defineGraph } from '@pikku/core/graph'

export const infrastructure = defineGraph({
  name: 'infrastructure',
  relations: { dependsOn: { from: 'service', to: 'service' } },
})
