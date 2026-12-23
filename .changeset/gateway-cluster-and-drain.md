---
'@pikku/core': patch
'@pikku/redis': patch
'@pikku/bun-server': patch
'@pikku/node-http-server': patch
---

AI gateway storage runs on a Valkey cluster. It accepts several node URLs, keeps one gateway's keys in one slot, installs its functions on every primary and reinstalls them on a server that lost them. Commands to Valkey time out after five seconds.

A stopping server finishes its open requests before it stops the services they use. `PikkuBunServer` accepts `shutdownGracePeriodMs` (default 10s) and closes what is still open after it.

`authBearer` answers 503 instead of 401 when `verify` throws `ServiceUnavailableError`.
