---
'@pikku/core': patch
---

Reduce per-call overhead by installing session accessors directly on the function wire, skipping unused service and credential lookups, and continuing local traces without a header round trip.
