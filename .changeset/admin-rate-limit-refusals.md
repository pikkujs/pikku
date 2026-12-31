---
'@pikku/addon-admin': patch
'@pikku/better-auth': patch
'@pikku/core': patch
---

`admin:getRateLimitRefusals({ since })` returns how many calls each route or tool refused for being over its rate limit, per hour. It needs the new scope `admin:rateLimits:read`, which `admin` already covers. Its `since` says when counting began, from the new optional `RateLimitService.refusalsSince`, which `InMemoryRateLimitService` sets.
