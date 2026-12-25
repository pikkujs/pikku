import { defineGraph } from '@pikku/core/graph'

export const membership = defineGraph({
  name: 'membership',
  temporal: true,
  relations: { belongsTo: { from: 'person', to: 'team' } },
})
