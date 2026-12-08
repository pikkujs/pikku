---
'@pikku/core': patch
'@pikku/cloudflare': patch
'@pikku/lambda': patch
'@pikku/azure-functions': patch
'@pikku/kysely': patch
'@pikku/redis': patch
'@pikku/mongodb': patch
---

A remote `rpc.invoke` of a function that returns nothing now resolves to `undefined`. The response has no body, which the deployment services rejected as a failed call (or, on Lambda, returned as an empty string).
