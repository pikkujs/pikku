---
'@pikku/core': patch
---

Expose the status of a returned web Response to HTTP middleware as it unwinds so that telemetry records failures before the HTTP runner writes the response body.
