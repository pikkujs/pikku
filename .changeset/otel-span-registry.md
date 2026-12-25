---
'@pikku/core': patch
---

Generate the existing OTLP span and event attribute allowlists from pinned OpenTelemetry, GenAI and Pikku definitions. Exported keys and storage types stay unchanged.

HTTP function spans now report standard uppercase methods such as `GET` and `POST`, with `_OTHER` for unknown methods. Update case-sensitive telemetry filters. Route definitions and request methods keep their existing values.
