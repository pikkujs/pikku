import { defineGraph } from '@pikku/core/graph'
import { createTextProvider } from '@pikku/core/messaging'
import { wireMessaging } from '#pikku/messaging'

export const unusedGraph = defineGraph({
  name: 'social',
  relations: { follows: { from: 'person', to: 'person' } },
})

export const unusedProvider = wireMessaging({
  name: 'unused',
  adapter: createTextProvider({
    destination: String,
    async send() {
      return { reference: 'UNUSED_PROVIDER_SENTINEL' }
    },
  }),
})
