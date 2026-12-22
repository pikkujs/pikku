---
'@pikku/redis': patch
'@pikku/cli': patch
---

Speed up Valkey atomic functions by reusing checked counters, batching adjacent hash updates and skipping redundant checks in generated Lua. Run `pikku all` to regenerate the operation bodies.
