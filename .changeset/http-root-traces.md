---
'@pikku/core': patch
---

Mark parentless HTTP server spans as trace roots so telemetry consumers can identify successful and failed requests. Preserve the parent of trusted inbound traces.
