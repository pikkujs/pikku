import { createTextProvider, wireMessaging } from '#pikku/messaging'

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
