---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely': patch
'@pikku/inspector-go': patch
---

Attention works across instances and per-unit deploys. The generated timer and `refreshAttention` run each attention func with `rpc.invoke`, so an attention func is an unexposed RPC again, with a `{ projectKey }` input and score output the inspector declares. An app's own attention func is `remote`, so a split deploy with `scaffold.meshRpc` can route to it. A `timeout` must be a number literal. `@pikku/kysely` gains `KyselyAttentionResultStore` on a new `pikku_attention` table, provided by `pikku dev` and `pikku serve` when there is a database. With a `leaseService`, timer checks on different instances do not overlap for the same project and widget unless a check outlives its lease. A manual refresh takes no lease.
