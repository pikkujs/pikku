---
'@pikku/cli': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

An addon can publish a route or channel action whose function is a `pikkuSubscribeFunc`, and an app mounts it with `refHTTP` or `refChannel` like any other. The generated types no longer name it as an RPC, which it is not. A contract with `tags` now type-checks as well, and mounting such a route without `sse: true` is reported as PKU956.
