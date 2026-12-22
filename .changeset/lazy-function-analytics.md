---
'@pikku/core': patch
---

Initialize per-invocation analytics only when a function first reads it, including when the host provides secrets.
