// These variables show in Studio's variable list only when pikku-admin is
// installed. Without it the same settings still apply: core reads the variable
// names directly and falls back to `config.attention`, then its defaults.
import { defineVariable } from '#pikku/addon/variables'
import { z } from 'zod'

const AttentionCheckRetriesSchema = z.coerce.number().int().min(1).max(10)
const AttentionRetryDelayMsSchema = z.coerce.number().int().min(0)
const AttentionCheckTimeoutMsSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(2_147_483_647)
const AttentionRefreshConcurrencySchema = z.coerce.number().int().min(1).max(64)

defineVariable({
  name: 'attentionCheckRetries',
  displayName: 'Attention check tries',
  description:
    'How many times an attention check is tried before the widget stores "couldn\'t check". Defaults to 3. An attention func can override it with `retries`.',
  variableId: 'ATTENTION_CHECK_RETRIES',
  schema: AttentionCheckRetriesSchema,
  optional: true,
})

defineVariable({
  name: 'attentionRetryDelayMs',
  displayName: 'Attention retry delay (ms)',
  description:
    'Milliseconds to wait between two tries of an attention check. Defaults to 1000. An attention func can override it with `retryDelay`.',
  variableId: 'ATTENTION_RETRY_DELAY_MS',
  schema: AttentionRetryDelayMsSchema,
  optional: true,
})

defineVariable({
  name: 'attentionCheckTimeoutMs',
  displayName: 'Attention check timeout cap (ms)',
  description:
    "The most one try of an attention check may take, in milliseconds. A try also stops at the func's `every` interval if that is shorter. Defaults to 300000 (5 minutes). An attention func can set its own `timeout`.",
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
