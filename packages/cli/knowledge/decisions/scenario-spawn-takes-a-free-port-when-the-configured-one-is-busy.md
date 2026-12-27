---
type: decision
title: scenario run --spawn takes a free port when the configured one is busy, and starts frontends only for a run that drives one
description: The environment's port is a default for a spawned server; a busy one moves the run to a free port, an explicit --api-url port fails clearly, and an API-only run passes --no-frontends
tags: cli, scenario, dev
---

# scenario run --spawn takes a free port when the configured one is busy

`pikku scenario run <env> --spawn` starts its own `pikku dev` and points the run at it
(`packages/cli/src/functions/commands/scenario.ts`, `pickSpawnPort` in
`packages/cli/src/server/spawn-dev-server.ts`).

- **The configured port is a default.** When the environment's `apiUrl` port (the starter's `ci` on 4020) is taken,
  the run asks the OS for a free port, says so, and sets the run's `apiUrl` to it before virtual users, step env or the
  server read it. Two CI runs on one machine no longer collide, and a stray server no longer stops a run.
- **An explicit port is kept.** A port given with `--api-url`, or an `apiUrl` with no port, is what was asked for: a
  busy one fails with the `assertPortFree` error, as before.
- **Frontends only when the run drives one.** The spawned server gets `--no-frontends` unless the environment names
  an app URL. An API-only run has no use for the frontend, and a frontend whose fixed port (7104) was taken stopped
  the whole server, so every scenario failed with ECONNREFUSED.

## Rejected

- Failing on any busy port: the run owns the server it spawns, so the port it is on is its own choice. Failing only
  moves the collision onto whoever runs CI twice.
- Moving the frontend to a free port as well: its URL is baked into the app's proxy and CORS settings, and the run
  that needs it names it in the environment. A busy frontend port in that case keeps its clear error.
