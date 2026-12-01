---
type: decision
title: Core keeps no test code and no private door for the test kit
description: The suites, tracer and decoders that tests use are in @pikku/test; core exports no private subpath for them, resetPikkuState empties the caches it derives, and the boundary script fails if the old one returns
tags: core, testing, packaging
---

# Core keeps no test code and no private door for the test kit

`@pikku/core` used to export `./testing` and `./telemetry-store/testing`, which
pulled `node:test` and `node:assert` into its source tree. That code now lives in
`@pikku/test` (see
[Test code lives outside core](../../../../test/knowledge/decisions/test-code-lives-outside-core.md)),
and `scripts/check-test-package-boundary.mjs` fails when anything under
`packages/core/src` imports a test runner or when core names `@pikku/test` in any
`package.json` field.

There is no `src/test-kit.ts` and no `@pikku/core/internal/test-kit` export; the
boundary script fails if any package names the subpath. It existed for a few
internals the suites needed, and each went elsewhere: the span limits and
helpers, the queue identity signer and `stableStringify` are copies in
`@pikku/test` (`src/oracles.ts`), on purpose, because a suite that measured core
with core's own limit or signer would agree with it by construction, and a test
fails when a copy drifts from what core's real tracer and `SignedQueueService`
do; the workflow step-name error the scenario runner threw is its own class in
`@pikku/test`; and the three caches `clearRuntimeCaches()` emptied are emptied by
`resetPikkuState()` itself (see `runtime-caches.ts`, a leaf module the state
module imports, so neither the caches' modules nor an import-time registration is
needed). `./internal/event-hub` and `./internal/platform-services` stay.

**What this rules out:** a private subpath for the test package (the next need is
met by a copy there, or by exporting something worth supporting), deprecation re-exports of the old subpaths (they would
need core to import the test package), and a core dev dependency on `@pikku/test`
(core's tests would then load a second copy of core from `dist`). Core's own tests
use private copies under `packages/core/test/support/`.
