---
'@pikku/core': patch
---

A platform services module always gets `services.secrets`: what an earlier module returned, or else the app's own. This
holds for `pikku dev`, `pikku serve` and every deploy provider, so a host can put a vault before them.
