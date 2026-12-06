import { pikkuFunc } from '#pikku/addon/function'
import { refreshAttention as refresh } from '@pikku/core/attention-func'
import { pikkuState } from '@pikku/core/state'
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
  // An addon's own services are only what it forwards. The func must see what
  // the scheduled path gives it (the app's singleton services, with its
  // `config`), so the app's are used and the store this addon holds wins.
  func: async ({ attentionResults }, data, { rpc, pikkuUserId }) =>
    (await refresh(
      { ...pikkuState(null, 'package', 'singletonServices'), attentionResults },
      { rpc, pikkuUserId },
      data
    )) ?? null,
})
