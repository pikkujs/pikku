# @pikku/test

The test kit for Pikku: the conformance suites a service implementation must
pass, plus the helpers the suites and the framework's own checks are built on.

| Import                        | What it holds                                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@pikku/test`                 | `defineServiceTests`, `defineQueueIdentityTransportTests`, `defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`, `RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics`, `clearPikkuRuntimeState` |
| `@pikku/test/telemetry-store` | `MemoryTelemetryStore` and `conformance`, the reference store and the suite a `TelemetryStore` backend must pass                                                                                                         |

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

The suites register their cases with `node:test`, so run the file with
`node --test` or `bun test`.
