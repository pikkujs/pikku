---
type: decision
title: App code imports only core services from core directly and reaches the rest through generated leaves
description: The core import check reports every @pikku/core import except @pikku/core/services, @pikku/core/collections and @pikku/core/webhook, suggests the generated leaf for subpaths that have one, and reads its lint severity from the root config for a main package
tags: cli, validate, imports, core
---

# App code imports only core services from core directly and reaches the rest through generated leaves

`packages/cli/src/functions/validate/core-import-checks.ts` holds the rule. `ALLOWED_SUBPATHS` is
`['@pikku/core/services', '@pikku/core/collections', '@pikku/core/webhook']`. `db/collections.ts` names the second: the CLI loads that file to generate from
it, so it cannot go through a generated leaf. The doc comment says that subpath holds concrete service implementations that picking is a
choice like picking a package, and that bootstrap code is already outside the `#pikku` contract and is where `process.env`
is allowed (`core-import-checks.ts:11-23`).

A specifier is checked only when it is a core import (`core-import-checks.ts:31-32`), and a core import that is not allowed
is reported (`core-import-checks.ts:139`). `LEAF_FOR_SUBPATH` gives the generated leaf to point at for subpaths that have one
(`core-import-checks.ts:43-69`).

The platform profile also covers infrastructure code that implements services. In its source and test directories the validator consults the generated exports before suggesting an application import. Libraries alongside the project can depend directly on runtime interfaces. An addon can map `#pikku/*` directly to its generated addon directory.

**What this rules out:** app code importing other `@pikku/core` subpaths directly.

**A hint has to name a leaf that exports the names.** The hint is chosen per subpath, so a name
an app needs that the hinted leaf does not re-export sends the app to an import that fails `pikku all`
with PKU724 (#2774). The runtime names apps reach for outside wired functions are re-exported
from the leaf the hint names: `runAgent` and `resolveModelAlias` from `#pikku/agent`,
`getMCPToolsMeta`, `runMCPTool` and `MCPError` from `#pikku/mcp`, `runConversation`,
`TargetAgentDriver` and `VirtualUserLLM` from `#pikku/scenarios` (both the full and the stub
barrel), and `getSchema` from `#pikku/utils`. `core-import-checks.test.ts` pins each hint against
the serializer that writes the leaf. Other names on those subpaths can still be hinted at a leaf
that lacks them; a check that reads the imported names is the follow-up.

An application that supplies platform services imports `pikkuPlatformServices` from
`#pikku/setup`. The app's integration tests can use `fetch` from `#pikku/http`,
`runScheduledTask` from `#pikku/scheduler` and `stopSingletonServices` from
`#pikku/setup`. These operations belong to the host. An addon can compare credentials
with `timingSafeStringEqual` from `#pikku/utils`. Hosts and addons can read their own
inspected models with `getModelDefinitions()` from `#pikku/agent`. It returns a copy so
an edit to an alias cannot change the runtime's declarations.

**The severity is read where it can be set.** A main package's `pikku.config.json` may hold only
`"main": true`, so for a main package `lint.coreImport` is read from the project root's config.
An addon and a standalone project read their own.
