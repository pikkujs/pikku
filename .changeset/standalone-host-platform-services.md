---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
'@pikku/queue-nats': patch
'@pikku/skills': patch
---

A host can name platform services modules for a standalone build. `pikku deploy plan`, `pikku deploy apply` and `pikku ci -p` take `--platformServices <module>`, repeatable; `pikku ci` hands it to its plan stage, moving a path inside the project into the worktree. `pikku dev` and `pikku serve` take `--platform-services` the same way, now repeatable. Modules run in the order given, each over what the ones before it returned, and a later module's key wins with a warning. A module may also export a `serverLifecycle`, which the standalone entry, the generic server entry, `pikku dev` and `pikku serve` run around the app's: start in order, stop in reverse. Every stop hook runs even when one fails, and a failed start stops what had already started. A host module inside the project's source, whether the host requested it or the provider names it, is not mistaken for the app's lifecycle. `pikku dev` and `pikku serve` now run every shutdown step even when one fails (a failed `beforeStop` used to skip stopping the services and the server), and `pikku serve` now stops cleanly on SIGTERM as well as SIGINT, so a supervisor's stop runs the host's drain; in both, a second signal while stopping is ignored.

Each backend whose provider takes the modules (standalone) gets them; the others are built without them, with a warning, and a run where no backend takes them is refused before anything builds or deploys. The build refuses a module named twice, one with neither export, one that would bundle a second `@pikku/core`, a project `@pikku/core` too old for host modules, and a package it cannot find (a compiled `pikku` binary has no install to fall back on). `@pikku/core/lifecycle` exports the `PlatformServicesModule` type, the shape of such a module.

New `@pikku/queue-nats/platform-services`: with `NATS_URL` set it connects to the stage's existing stream as `connectNats` does, registers the queue workers in `afterStart` and, in `beforeStop`, waits up to 10 seconds for the queue jobs and recurring fires in flight before the app's services stop (work still running after that is acknowledged if it finishes before the connection closes, and otherwise may be redelivered after its `ack_wait`); without `NATS_URL` it returns nothing, so the same build runs on the in-memory queue. `NatsLifecycle` gains an optional `drain()`, and `NatsServiceFactory` a `drainScheduler()`. `ProviderAdapter.platformServicesModule` may now return a list, and is called once without a context before anything builds; a caller that assumed a string return must handle a list. `@pikku/cli` now depends on `@pikku/queue-nats`.
