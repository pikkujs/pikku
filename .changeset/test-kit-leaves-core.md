---
'@pikku/test': patch
'@pikku/core': patch
'@pikku/deploy': patch
'@pikku/kysely': patch
'@pikku/kysely-postgres': patch
'@pikku/kysely-sqlite': patch
'@pikku/kysely-node-sqlite': patch
'@pikku/kysely-bun-sqlite': patch
'@pikku/redis': patch
'@pikku/mongodb': patch
'@pikku/queue-pg-boss': patch
'@pikku/queue-bullmq': patch
'@pikku/queue-nats': patch
'@pikku/cloudflare': patch
'@pikku/lambda': patch
'@pikku/azure-functions': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

The test kit moved from `@pikku/core` to a new MIT-licensed package,
`@pikku/test`. `defineServiceTests`, `defineQueueIdentityTransportTests`,
`defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`,
`RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics` and
`clearPikkuRuntimeState` are imported from `@pikku/test`; `MemoryTelemetryStore`
and `conformance` from `@pikku/test/telemetry-store`. Install it as a dev
dependency. `@pikku/core` no longer exports `./testing` or
`./telemetry-store/testing`, and keeps no code that imports `node:test`. The
suites measure core with their own copies of the few internals they need, and
core exports no private subpath for them.
