import { pikkuFunc } from '#pikku/addon/function'
import type { ListenerStatus } from '@pikku/core/services'
import { requireTriggerSourceStore } from '../lib/require-trigger-source-store.js'

export const triggerListenerStatus = pikkuFunc<
  null,
  { listeners: ListenerStatus[] }
>({
  title: 'Trigger Listener Status',
  description:
    'Every in-process listener source (wireTriggerSource) the trigger runner has started, with whether it is running, stopped or failed, when it started, when it last fired, and the last error from starting or stopping it. Empty when the store keeps no listener status.',
  tags: ['admin:triggers'],
  expose: true,
  scopes: ['admin:triggers:read'],
  func: async ({ triggerSourceStore }) => ({
    listeners:
      (await requireTriggerSourceStore(
        triggerSourceStore
      ).listListenerStatuses?.()) ?? [],
  }),
})
