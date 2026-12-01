---
type: decision
title: Core keeps no test code, and shares its internals with the test kit on one unsupported subpath
description: The suites, tracer and decoders that tests use are in @pikku/test; what they need from core's internals is exported from @pikku/core/internal/test-kit, which is not a supported API
tags: core, testing, packaging
---

# Core keeps no test code, and shares its internals with the test kit on one unsupported subpath

`@pikku/core` used to export `./testing` and `./telemetry-store/testing`, which
pulled `node:test` and `node:assert` into its source tree. That code now lives in
`@pikku/test` (see
[Test code lives outside core](../../../../test/knowledge/decisions/test-code-lives-outside-core.md)),
and `scripts/check-test-package-boundary.mjs` fails when anything under
`packages/core/src` imports a test runner or when core names `@pikku/test` in any
`package.json` field.

`@pikku/core/internal/test-kit` is the one door left open. It exports the span
limits and helpers, the queue identity signer and `clearRuntimeCaches()`, because
the recording tracer, the queue suites and `clearPikkuRuntimeState` need them and
they are not public. Like `./internal/event-hub`, it is excluded from
`public-surface.json` and from the API report: no compatibility promise, and an
app must not import it. Keep it small; a name belongs there only when a moved
suite cannot be written without it.

**What this rules out:** deprecation re-exports of the old subpaths (they would
need core to import the test package), and a core dev dependency on `@pikku/test`
(core's tests would then load a second copy of core from `dist`). Core's own tests
use private copies under `packages/core/test/support/`.
