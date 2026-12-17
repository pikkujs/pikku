import { pikkuFunc } from '#pikku/addon/function'
import type { GatewayStatus } from '@pikku/core/services'
import { requireTriggerSourceStore } from '../lib/require-trigger-source-store.js'

// knowledge: decisions/runtime-status-reads-are-new-functions-not-fields-on-the-trigger-source-list.md
export const gatewayStatus = pikkuFunc<null, { gateways: GatewayStatus[] }>({
  title: 'Gateway Status',
  description:
    'Every wired gateway the runner has seen traffic for, with when a platform handshake last succeeded, when a message was last accepted, and the last request it refused with its reason. Empty when the store keeps no gateway status.',
  tags: ['admin:gateways'],
  expose: true,
  scopes: ['admin:gateways:read'],
  func: async ({ triggerSourceStore }) => ({
    gateways:
      (await requireTriggerSourceStore(
        triggerSourceStore
      ).listGatewayStatuses?.()) ?? [],
  }),
})
