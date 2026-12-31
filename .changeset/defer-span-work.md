---
'@pikku/core': patch
'@pikku/otel': patch
---

Skip span metadata and function timing when no span opens. Reduce OTLP overhead for plain log messages and use native trace and span ID decoding where available.
