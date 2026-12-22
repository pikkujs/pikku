---
'@pikku/core': patch
---

A workflow orchestrator job whose pass settled the run as failed is now discarded instead of rethrown, so queue backends (the `@pikku/cloudflare` `/__pikku/queue-job` route among them) no longer redeliver it. The redelivery only saw a settled run and returned success, while the failure stayed on the run. A redelivery of a settled, non-completed run now logs a warning. The "workflows that need a session require a sessionStore" error and its decision doc name the real stores (`@pikku/kysely`, `@pikku/redis`, `@pikku/mongodb`, core's `InMemorySessionStore`) instead of `@pikku/better-auth`.
