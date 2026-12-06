import { pikkuFunc } from '#pikku/addon/function'
import { refreshAttention as refresh } from '@pikku/core/attention-func'
import type { AttentionResult } from '@pikku/core/attention-func'
import type { AttentionInput } from './get-attention.function.js'

export const refreshAttention = pikkuFunc<
  AttentionInput,
  AttentionResult | null
>({
  title: 'Refresh Attention',
  description:
    'Runs a widget’s attention func for a project now and returns what it stored. The project is then kept fresh on the func’s schedule.',
  tags: ['admin:attention'],
  expose: true,
  // Core runs the check with the app's singleton services, like the schedule.
  func: async ({ attentionResults }, data, { rpc, pikkuUserId }) =>
    (await refresh({ attentionResults }, { rpc, pikkuUserId }, data)) ?? null,
})
