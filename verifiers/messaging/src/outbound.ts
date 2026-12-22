import { wireMessaging } from '#pikku/messaging'
import { createTextProvider } from '@pikku/core/messaging'

// Only the generated bootstrap imports this file.
export const alerts = wireMessaging({
  name: 'alerts',
  adapter: createTextProvider({
    destination: (value) => String(value),
    async send({ to, text }) {
      return { reference: `${to}:${text}` }
    },
  }),
})
