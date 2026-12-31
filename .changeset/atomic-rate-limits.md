---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/redis': patch
'@pikku/skills': patch
'@pikku/test': patch
---

Rate limits on Valkey run as one atomic function, and total the calls they refuse per route or tool and hour. Read the totals with `rateLimitService.refusals({ since })`. `RedisRateLimitService` also takes an ioredis `Cluster`, needs Valkey or Redis 7 with a login that may use `FUNCTION` and `FCALL`, and starts new windows once after the upgrade.

Atomic functions can write before a refusal returns, expire a key with `store.expire` and read what is left with `store.remaining`. A loop that both checks and writes items no longer compiles, because a later item's refusal kept the earlier items' writes: check in one loop and write in a second.
