// These variables show in Studio's variable list only when pikku-admin is
// installed. Without it the same settings still apply: core reads the variable
// names directly and falls back to `config.attention`, then its defaults.
import { defineVariable } from '#pikku/addon/variables'
import { z } from 'zod'

export const AttentionCheckTimeoutMsSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(2_147_483_647)
export const AttentionRefreshConcurrencySchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(64)

defineVariable({
  name: 'attentionCheckTimeoutMs',
  displayName: 'Attention refresh timeout cap (ms)',
  description:
    "The most one scheduled attention refresh may take, in milliseconds. A refresh also stops at the func's `every` interval if that is shorter. Defaults to 300000 (5 minutes). An attention func can set its own `timeout`.",
  variableId: 'ATTENTION_CHECK_TIMEOUT_MS',
  schema: AttentionCheckTimeoutMsSchema,
  optional: true,
})

defineVariable({
  name: 'attentionRefreshConcurrency',
  displayName: 'Attention refresh concurrency',
  description:
    'How many projects one scheduled attention refresh checks at the same time. Defaults to 4; raise it only if the checks are cheap.',
  variableId: 'ATTENTION_REFRESH_CONCURRENCY',
  schema: AttentionRefreshConcurrencySchema,
  optional: true,
})
