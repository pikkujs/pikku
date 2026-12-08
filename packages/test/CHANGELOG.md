# @pikku/test

## 0.12.2

### Patch Changes

- aaa22ea: Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` and `KyselyCacheService` (each taking a `maxEntries` option, which `pikku dev` fills from `config.cache.maxEntries`), `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
- 258146e: `TelemetryStore` can list individual calls. `rootSpans(scope, { since, until?, limit?, functionId?, wireType?, status?, minDurationMs?, tenant? })` returns the root spans of a window, newest first, where the existing reads only return totals per function. The in-memory store and the conformance suite in `@pikku/test/telemetry-store` implement and check it, so a backend that implements `TelemetryStore` needs the method before it passes.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167

## 0.12.1

### Patch Changes

- 0ef7e53: `postScenarioJson` and `ScenarioJsonRequest` are scenario-authoring helpers, so they moved from `@pikku/core/virtual-user` to `@pikku/test/scenario`. The generated scenario barrel re-exports them from there; the barrel of a project with no scenarios no longer carries them.
- b0527f3: The scenario runtime moved from `@pikku/core` to `@pikku/test`.
  `@pikku/core/scenario`, `@pikku/core/scenario/coverage` and
  `@pikku/core/services/file-scenario-run-store` are now
  `@pikku/test/scenario`, `@pikku/test/scenario/coverage` and
  `@pikku/test/scenario/run-store`, and core no longer ships the scenario
  service, features, polling helpers or run store. A project that declares a
  scenario, a feature or a step installs `@pikku/test` as a dev dependency and
  reruns `pikku all`; a project that declares none gets a `#pikku/scenarios`
  barrel that imports nothing from it. Upgrade `@pikku/cli` and `@pikku/core`
  together and rerun `pikku all`: an older CLI writes a barrel that imports
  `@pikku/core/scenario`, so the new core with the old CLI fails `tsc`. `@pikku/cli` depends on `@pikku/test` and
  `@pikku/playwright` takes it as a peer dependency, so a driver that augments
  `PikkuBrowserWire` targets `@pikku/test/scenario`. Core keeps the meta
  vocabulary the inspectors write (`ScenarioStepMeta`, `ScenarioSurface`,
  `FeaturesMeta`, exported from `@pikku/core/workflow`) and the
  `PikkuWireExtensions` seam. `scenarioStepKind` moved from core's function meta
  to `ScenarioFunctionMeta`. Apps keep importing the scenario surface from
  `#pikku/scenarios`.

  `resetPikkuState()` now also empties the middleware, permission and channel-middleware
  caches built from the registry it discards, and `@pikku/core` no longer has an
  `internal/test-kit` subpath: `@pikku/test` carries its own copies of what it
  measured core with.

- 2702108: The test kit moved from `@pikku/core` to a new MIT-licensed package,
  `@pikku/test`. `defineServiceTests`, `defineQueueIdentityTransportTests`,
  `defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`,
  `RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics` and
  `clearPikkuRuntimeState` are imported from `@pikku/test`; `MemoryTelemetryStore`
  and `conformance` from `@pikku/test/telemetry-store`. Install it as a dev
  dependency. `@pikku/core` no longer exports `./testing` or
  `./telemetry-store/testing`, and keeps no code that imports `node:test`. The
  suites measure core with their own copies of the few internals they need, and
  core exports no private subpath for them.
- Updated dependencies [85c3ea6]
- Updated dependencies [960c49a]
- Updated dependencies [d285dfc]
- Updated dependencies [0ef7e53]
- Updated dependencies [b0527f3]
- Updated dependencies [9de0849]
- Updated dependencies [cb1693c]
- Updated dependencies [2702108]
- Updated dependencies [22c255f]
  - @pikku/core@0.12.165
