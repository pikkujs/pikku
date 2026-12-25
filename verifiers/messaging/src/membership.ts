import { defineGraph } from '@pikku/core/graph'

export const members = defineGraph({
  name: 'membership',
  temporal: true,
  relations: { belongsTo: { from: 'person', to: 'team' } },
})
