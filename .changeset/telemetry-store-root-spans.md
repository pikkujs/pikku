---
'@pikku/core': patch
'@pikku/test': patch
---

`TelemetryStore` can list individual calls. `rootSpans(scope, { since, until?, limit?, functionId?, wireType?, status?, minDurationMs?, tenant? })` returns the root spans of a window, newest first, where the existing reads only return totals per function. The in-memory store and the conformance suite in `@pikku/test/telemetry-store` implement and check it, so a backend that implements `TelemetryStore` needs the method before it passes.
