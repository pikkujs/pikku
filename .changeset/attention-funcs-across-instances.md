---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely': patch
'@pikku/inspector-go': patch
---

Attention works across instances and per-unit deploys. The generated timer and `refreshAttention` run each attention func with `rpc.invoke`, so an attention func is an unexposed RPC again, with a `{ projectKey }` input and score output the inspector declares. A `timeout` must be a number literal. `@pikku/kysely` gains `KyselyAttentionResultStore` on a new `pikku_attention` table, provided by `pikku dev` and `pikku serve` when there is a database. With a `leaseService`, instances never check the same project and widget at once.
