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
    'Runs a widget’s attention func for a project now, retrying the check, and returns what it stored. The project is then kept fresh on the func’s schedule.',
  tags: ['admin:attention'],
  expose: true,
  func: async ({ attentionResults, variables }, data, { rpc, pikkuUserId }) =>
    (await refresh(
      { attentionResults, variables },
      { rpc, pikkuUserId },
      data
    )) ?? null,
})
