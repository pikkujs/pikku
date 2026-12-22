---
'@pikku/core': patch
'@pikku/cloudflare': patch
'@pikku/azure-functions': patch
---

A workflow orchestrator job whose pass settled the run as failed is now discarded instead of rethrown, so queue backends no longer redeliver it. The redelivery only saw a settled run and did nothing, while the failure stays on the run and in the log. A run that is still unsettled, or unwinding, keeps its retry. A skipped job for a settled run that did not complete or get cancelled now logs a warning.

`@pikku/cloudflare` (the native `queue()` handler) and `@pikku/azure-functions` now acknowledge a discarded job instead of failing the batch or the invocation, so the rest of a Cloudflare batch still runs. The "workflows that need a session require a sessionStore" error and its decision doc name the real stores (`@pikku/kysely`, `@pikku/redis`, `@pikku/mongodb`; `InMemorySessionStore` from `@pikku/core/services` for local use) instead of `@pikku/better-auth`.
