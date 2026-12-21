---
'@pikku/kysely': patch
---

`KyselyCacheService` works on serverless hosts: `sweep()` is public, `sweepIntervalMs: 0` starts no timer so the host can call `sweep()` itself, and a timer without `unref` (Cloudflare Workers) no longer throws. The `maxEntries` trim is a single bounded statement with one parameter on every dialect (including D1), so a large overshoot no longer exceeds bound-variable limits, and a row a concurrent `set()` renewed is kept.

