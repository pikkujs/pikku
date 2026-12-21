---
'@pikku/core': patch
'@pikku/test': patch
'@pikku/skills': patch
---

Allow incident readers to detect recently completed HTTP failures from longer requests. Telemetry stores can apply the new completion interval before limiting root spans. The shared store tests check the interval boundaries.
