import type {
  MessagingAdapter,
  InboundMessage,
  OutboundMessage,
} from '@pikku/core/messaging'
import { wireMessaging } from '@pikku/core/messaging'
import { handleChatMessage } from '../functions/messaging/handle-chat-message.function.js'

/**
 * Use messaging for conversational transports — Slack, WhatsApp, a web chat
 * widget. The adapter's job is to turn one platform's messages into the shape
 * every handler sees, and to send a reply back the way it came.
 *
 * That is the whole test of whether something belongs here: is there a sender,
 * and can you answer them? The payment webhook used to be wired as a conversation and
 * failed both — it now lives in `functions/orders/handle-payment-webhook` behind
 * an ordinary HTTP route, which is what a webhook is.
 */

// @snippet start messagingAdapter
// A messaging adapter normalizes platform-specific payloads into InboundMessage.
const webChatAdapter: MessagingAdapter = {
  name: 'webchat',
  parse(data: unknown): InboundMessage | null {
    const msg = data as Record<string, unknown>
    if (!msg.text) return null
    return {
      senderId: String(msg.clientId ?? 'anon'),
      text: String(msg.text),
      raw: data,
    }
  },
  async send(_senderId: string, _message: OutboundMessage) {
    // Where a real adapter answers the visitor — over the socket for a web chat,
    // via the platform's API for Slack or WhatsApp.
  },
  async init(_onMessage: (msg: InboundMessage) => Promise<void>) {
    // Where a real adapter subscribes to the platform and calls `onMessage` for
    // each inbound message. Empty here, which is why nothing yet reaches the
    // handler: this is the seam to fill in per platform.
  },
  async close() {},
}
// @snippet end messagingAdapter

// @snippet start messagingWebsocket
// WebSocket transport — browser clients connect directly.
// The adapter handles upgrade handshake and binary framing.
wireMessaging({
  name: 'webchat',
  type: 'websocket',
  route: '/chat',
  adapter: webChatAdapter,
  func: handleChatMessage,
  auth: false,
})
// @snippet end messagingWebsocket
