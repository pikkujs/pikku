---
'@pikku/deploy-standalone': patch
---

A standalone build now hands a platform services module the app's own `secrets`, as `pikku dev` and `pikku serve` do, so
a host can put a vault before them.
