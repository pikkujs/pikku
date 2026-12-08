---
'@pikku/core': patch
'@pikku/kysely': patch
---

Audit records are no longer silently dropped. `KyselyAuditService` used the query id (`q-1`, `q-2`…) as the row id, which repeats on every call, so later rows were ignored as duplicates. Every event written through an audit log now gets its own `eventId`. Records already dropped cannot be recovered.
