---
'@pikku/cli': patch
---

One `pikku all` on a clean checkout is now complete for the wirings it generates itself. The mesh RPC, webhook, webhook source, remote job, workflow route and CLI channel files are written before services, middleware, the typed RPC, HTTP and queue maps and the bootstrap, so their functions no longer appear only after a second run.
