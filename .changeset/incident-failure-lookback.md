---
'@pikku/core': patch
---

Allow stage monitors to set the same `failureLookbackMs` on `readIncidentFailures` and `IncidentManager` to cover late telemetry between scans. The default remains one minute.
