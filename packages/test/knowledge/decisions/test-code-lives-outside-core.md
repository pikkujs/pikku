---
type: decision
title: Test code lives outside core
description: The conformance suites, the recording tracer, the OTLP decoders and the reference telemetry store are in @pikku/test, which core never names; core exposes the few internals they need on ./internal/test-kit
tags: [test, core, packaging]
---

# Test code lives outside core

Core is what a deployed app runs. The suites an adapter must pass
(`defineServiceTests`, `defineQueueIdentityTransportTests`,
`defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`), the
`RecordingTracer`, the OTLP decoders, `MemoryTelemetryStore` with its
`conformance`, and `clearPikkuRuntimeState` import `node:test` and
`node:assert`, and nothing in production uses them. They sit in this package, MIT
like core and the adapters that depend on it in their tests.

- `@pikku/core` is a **peer** dependency, so the suites exercise the same copy of
  core the app does. Two copies would make the error classes and the module state
  they share (`pikkuState`) diverge.
- Nothing that ends up in a user's app runtime names this package, and core never
  does, even as a dev dependency. `scripts/check-test-package-boundary.mjs`
  enforces it, and fails when core's source imports `node:test` or `node:assert`.
- Core's own tests cannot use this package: they test the source tree, and
  depending on the package would load a second copy of core from `dist`. Core
  keeps private copies of `RecordingTracer`, the OTLP decoder and
  `QueuedWorkflowHarness` in `packages/core/test/support/`, about 540 duplicated
  lines accepted, with the cost that a fix to one has to be made in the other.
  The tests of core's in-memory services that run the
  conformance suites live here instead, and reach core through its public
  subpaths like every adapter's tests.
- What the suites need from core that is not public is on
  `@pikku/core/internal/test-kit`: the span limits and helpers
  (`SPAN_LIMITS`, `nowUnixNano`, `redactSpanError`, `setBoundedAttribute`), the
  queue identity signer (`QUEUE_IDENTITY_SECRET_NAME`, `signQueueIdentity`) and
  `clearRuntimeCaches`. It is not a supported API: a name can change or go in any
  release, and only this package should import it.
- The workflow trace matrix stays in core's tests
  (`packages/core/test/support/trace-matrix`); it exercises core's runners
  directly and is no use to an adapter.
- Hard cut: core re-exports nothing from here, since that would need core to
  import this package.
