import { pikkuSessionlessFunc } from '#pikku/function'

/**
 * Handles incoming web chat messages.
 *
 * It exists because the web chat socket was wired to `handlePaymentWebhook` —
 * the handler that marks orders paid or failed from the body of the message it
 * is given. Nothing reached it, because the demo adapter's `init` is a stub that
 * never registers a callback, so the mis-wiring was inert rather than
 * exploitable. It would not have stayed inert: the moment somebody filled that
 * adapter in to make chat work, an unauthenticated socket would have been able
 * to mark any order paid by naming its id.
 *
 * Keep payment events and chat messages in separate handlers.
 */
// @coverage-unreachable a messaging WebSocket's message handler is never invoked in a generated app: `wireMessaging` registers the channel with an inline empty `onMessage` and puts the real handler in channel meta, but codegen does not emit the messaging channel, so route resolution finds nothing and runs the stub. Framework gap, not a template one.
export const handleChatMessage = pikkuSessionlessFunc({
  expose: false,
  description: 'Handle an inbound webchat message over WebSocket.',
  func: async ({ logger }, { text }: { text: string; raw: unknown }) => {
    logger.info({ event: 'webchat_message', length: text.length })
    // A real shop would answer here — hand the text to the assistant agent, or
    // queue it for a human. Deliberately not the payment handler.
    return { text: 'Thanks for your message.' }
  },
})
