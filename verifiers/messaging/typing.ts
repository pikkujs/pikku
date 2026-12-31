// Compile only. Keep outside src so inspection never registers these fixtures.
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  wireMessaging,
  type InboundMessage,
  type MessagingAdapter,
  type OutboundMessage,
  type PikkuMessagingAdapterFactory,
} from '#pikku/messaging'
import type { NamedSingletonServices } from '#pikku/pikku-services.gen.js'
import { alerts } from './src/outbound.js'

interface ChatInput extends InboundMessage {
  metadata: { channelId: string }
}
type ChatReply = OutboundMessage<{ blocks: string[] }>
declare const chat: MessagingAdapter<ChatInput, ChatReply>
declare const sms: MessagingAdapter
const echo = pikkuSessionlessFunc<InboundMessage, OutboundMessage>({
  func: async (_, data) => ({ text: data.text }),
})
const specific = pikkuSessionlessFunc<ChatInput, ChatReply>({
  func: async (_, data) => ({
    richContent: { blocks: [data.metadata.channelId] },
  }),
})
const factory: PikkuMessagingAdapterFactory<typeof chat> = ({ logger }) => {
  logger.getLogs()
  return chat
}
const base = { name: 'chat', type: 'listener' } as const
wireMessaging({ ...base, adapter: sms, func: echo })
wireMessaging({ ...base, adapter: chat, func: echo })
wireMessaging({ ...base, adapter: factory, func: specific })
wireMessaging({
  ...base,
  adapter: async ({ logger }) => {
    logger.getLogs()
    return chat
  },
  func: {
    func: async (_, data, wire) => {
      const id: string = data.metadata.channelId
      // @ts-expect-error Only the channel is available here.
      await wire.messaging.reply({ text: data.metadata.phone })
      await wire.messaging.reply({ richContent: { blocks: [id] } })
      // @ts-expect-error The provider expects string blocks.
      await wire.messaging.reply({ richContent: { blocks: [1] } })
      return { text: id }
    },
  },
})
const wrong = pikkuSessionlessFunc({
  func: async (_, data: { orderId: number }) => ({
    text: String(data.orderId),
  }),
})
// @ts-expect-error A message has no order ID.
wireMessaging({ ...base, adapter: chat, func: wrong })
// @ts-expect-error A generic adapter cannot promise chat metadata.
wireMessaging({ ...base, adapter: sms, func: specific })
const invalid = { func: async () => ({ text: 42 }) }
// @ts-expect-error An invalid return value is not a reply.
wireMessaging({ ...base, adapter: chat, func: invalid })
const cards = { func: async () => ({ richContent: { cards: [] } }) }
// @ts-expect-error Native replies must match the adapter.
wireMessaging({ ...base, adapter: chat, func: cards })
const dual = wireMessaging({
  ...base,
  adapter: chat,
  provider: alerts,
  func: specific,
})
export const receipt: Promise<{ reference: string }> = dual.send({
  to: 'ops',
  text: 'ok',
})
// @ts-expect-error Direct sends still use the provider's destination.
void alerts.send({ to: 42, text: 'bad' })

// A transport that ignores replies can implement send without parameters.
wireMessaging({
  ...base,
  adapter: {
    name: 'noop',
    parse: (data) => chat.parse(data),
    async send() {},
    async init() {},
    async close() {},
  },
  func: echo,
})

export async function verifyRemoval({ graph }: NamedSingletonServices) {
  const { membership, infrastructure } = graph
  // @ts-expect-error an ordinary graph has no history to remove from
  void infrastructure.anonymise
  // @ts-expect-error the definition has no such node type
  await membership.erase('project', { type: 'company', id: 'acme' })
  const sam = membership.node('person', 'sam')
  return membership.anonymise('project', sam)
}
