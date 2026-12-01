# @pikku/test

The test kit for Pikku: the scenario runtime, the conformance suites a service
implementation must pass, plus the helpers the suites and the framework's own
checks are built on.

| Import                           | What it holds                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@pikku/test`                    | `defineServiceTests`, `defineQueueIdentityTransportTests`, `defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`, `RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics`, `clearPikkuRuntimeState`      |
| `@pikku/test/telemetry-store`    | `MemoryTelemetryStore` and `conformance`, the reference store and the suite a `TelemetryStore` backend must pass                                                                                                              |
| `@pikku/test/scenario`           | `createScenarioRunner`, `PikkuScenarioService`, `addFeature`/`getFeatures`, `pollUntil`, `requireScenarioEnv`, the scenario wire and meta types: what `pikku scenario run` and the generated `#pikku/scenarios` barrel import |
| `@pikku/test/scenario/coverage`  | `readScenarioCoverage`, `aggregateScenarioCoverageGaps`                                                                                                                                                                       |
| `@pikku/test/scenario/run-store` | `FileScenarioRunStore` and the run record types, without `node:test`                                                                                                                                                          |

Nothing here is part of a deployed app, so install it as a dev dependency.
`@pikku/core` is a peer dependency: the suites exercise the copy of core your
project already uses.

## Install

```bash
npm install --save-dev @pikku/test
```

## Usage

```typescript
import { defineServiceTests } from '@pikku/test'

defineServiceTests({
  name: 'my lease service',
  services: {
    leaseService: async () => new MyLeaseService(),
  },
})
```

A project that declares a scenario, a feature or a step needs this package
installed: `pikku all` then generates a `#pikku/scenarios` barrel that imports
`@pikku/test/scenario`. A project that declares none gets a barrel that does not.

The suites register their cases with `node:test`, so run the file with
`node --test` or `bun test`.
