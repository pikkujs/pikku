---
type: decision
title: The pikku CLI runs on Bun only
description: pikku needs Bun 1.5 or later; the bin keeps its node shebang and, started on Node, re-runs itself on bun, or says how to get it
tags: cli, bin, runtime, node, bun
---

# The pikku CLI runs on Bun only

`packages/cli/bin/pikku.ts` decides with `decideRuntime`
(`packages/cli/src/utils/runtime-check.ts`) before it imports the CLI:

- on Bun 1.5 or later it runs;
- on an older Bun it says to run `bun upgrade` and exits 1;
- on Node it spawns `bun <this entry> <args>` with inherited stdio, exits with
  the child's code (or re-raises its signal), and forwards SIGTERM and SIGHUP,
  not SIGINT, which the terminal already delivers to the child;
- when there is no bun on PATH it says where to get it and exits 1.

**Why:** Node and Bun each had their own dev server, TypeScript loader, coverage
backend and SQLite driver in the CLI, and a fault in one did not show in the
other. One runtime is one tested stack and fewer packages.

**What stays on Node:** the libraries, and what an app deploys. Generated code
that an app may run on Node keeps its Node branches.

**What stays with esbuild:** `deploy.bundler: "esbuild"` and the runtime-tier
check in `runtime-verifier.ts`. Both run on Bun. The bundler is a project setting
and is not dropped until the apps that set it are proven on Bun's.

**Rejected:** a `#!/usr/bin/env bun` shebang. It breaks `npx pikku` with an error
that does not say what is missing.
