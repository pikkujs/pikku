---
'@pikku/kysely': patch
---

`KyselyCacheService` works on serverless hosts: `sweep()` is public, `sweepIntervalMs: 0` starts no timer so the host can call `sweep()` itself, and a timer without `unref` (Cloudflare Workers) no longer throws. The `maxEntries` trim deletes in batches of 500, so a large overshoot no longer exceeds SQLite and libSQL bound-variable limits.
