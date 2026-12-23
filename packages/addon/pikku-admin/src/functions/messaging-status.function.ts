import { pikkuFunc } from '#pikku/addon/function'
import type { MessagingStatus } from '@pikku/core/services'
import { requireTriggerSourceStore } from '../lib/require-trigger-source-store.js'

// knowledge: decisions/runtime-status-reads-are-new-functions-not-fields-on-the-trigger-source-list.md
export const messagingStatus = pikkuFunc<
  null,
  { messaging: MessagingStatus[] }
>({
  title: 'Messaging Status',
  description:
    'Every messaging registration the runner has seen traffic for, with when a platform handshake last succeeded, when a message was last accepted, and the last request it refused with its reason. Empty when the store keeps no messaging status.',
  tags: ['admin:messaging'],
  expose: true,
  scopes: ['admin:messaging:read'],
  func: async ({ triggerSourceStore }) => ({
    messaging:
      (await requireTriggerSourceStore(
        triggerSourceStore
      ).listMessagingStatuses?.()) ?? [],
  }),
})
