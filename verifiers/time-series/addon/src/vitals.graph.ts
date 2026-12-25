import { defineGraph } from '@pikku/core/graph'

export const care = defineGraph({
  name: 'care',
  relations: { sees: { from: 'clinician', to: 'patient' } },
})
