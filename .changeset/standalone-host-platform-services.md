---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
'@pikku/queue-nats': patch
'@pikku/skills': patch
---

A host can name platform services modules for a standalone build. `pikku deploy plan`, `pikku deploy apply` and `pikku ci` take `--platformServices <module>`, repeatable; `pikku ci` hands it to its plan stage. Modules run in the order given, each over what the ones before it returned, and a later module's key wins with a warning (`composePlatformServices` in `@pikku/core/lifecycle`). A module may also export a `serverLifecycle`, which the standalone entry runs around the app's: start in order, stop in reverse (`composeServerLifecycles`). A provider that names its own modules refuses the flag instead of building without it.

New `@pikku/queue-nats/platform-services`: with `NATS_URL` set it connects to the stage's existing stream as `connectNats` does, registers the queue workers once the singletons exist and drains them before the app's services stop; without `NATS_URL` it returns nothing, so the same build runs on the in-memory queue. `NatsLifecycle` gains `drain()`. `@pikku/cli` now depends on `@pikku/queue-nats`.
