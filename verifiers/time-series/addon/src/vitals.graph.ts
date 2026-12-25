import { defineGraph } from '@pikku/core/graph'

export const care = defineGraph({
  name: 'care',
  relations: { sees: { from: 'clinician', to: 'patient' } },
})

export const shifts = defineGraph({
  name: 'shifts',
  temporal: true,
  relations: { covers: { from: 'clinician', to: 'patient' } },
})
