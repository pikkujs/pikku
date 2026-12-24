---
'@pikku/redis': patch
---

The AI gateway no longer hangs when it starts while its Valkey cluster is down. It starts once the cluster recovers, or fails after 30 seconds so its supervisor can restart it.
