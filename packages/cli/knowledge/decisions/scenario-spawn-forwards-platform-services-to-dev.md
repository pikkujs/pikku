---
type: decision
title: scenario run --spawn forwards --platform-services to the pikku dev it starts and leaves validation to dev
description: The spawned dev server is a child process, so the option is passed as repeated flags; resolution, validation and refusal stay in pikku dev, and the option without --spawn is refused
tags: cli, scenario, dev, platform-services
---

# scenario run --spawn forwards --platform-services to the pikku dev it starts

`pikku scenario run <env> --spawn` starts `pikku dev` as a child process (`spawnDevServer` in
`packages/cli/src/server/spawn-dev-server.ts`). A project whose core services live in a `pikkuPlatformServices`
module (PKU726) needs that module in the server the scenarios call, or the server builds with its defaults (for
example a schema service that does not reject unknown fields).

- `scenario run` takes `--platform-services` (repeatable, also `--platformServices`) and `spawnDevServer` passes
  each one on as `--platform-services <module>`, in order.
- Nothing is resolved or checked in the parent: the module path is read from the project root by `pikku dev`, and a
  missing, duplicate or second-core module is refused by `pikku dev`'s own rules
  (`platform-services-option.ts`). The run then fails with the spawn error carrying dev's message.
- Without `--spawn` the option is refused up front: the run drives a server that is already up, which the option
  cannot change, and ignoring it silently would reproduce the bug it fixes.

## Rejected

- Loading the module in the `scenario run` process: the services belong to the server, not to the runner.
- Resolving the path in the parent: it would duplicate dev's rules, and relative paths already resolve from the same
  project root.
