import { createTextProvider } from '@pikku/core/messaging'
import { wireMessaging } from '#pikku/messaging'
import { log } from './hook-log.js'

/** A provider whose real send would show in the log. */
export const chat = wireMessaging({
  name: 'chat',
  adapter: createTextProvider({
    destination: (value) => String(value),
    send: async ({ to, text }: { to: string; text: string }) => {
      await log(`really sent to ${to}: ${text}`)
      return { reference: 'real' }
    },
  }),
})
