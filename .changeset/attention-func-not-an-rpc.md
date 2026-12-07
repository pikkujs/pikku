---
'@pikku/inspector-go': patch
---

A `pikkuAttentionFunc` is no longer registered as an RPC and no longer gets an input or output contract. `pikku all` stops reporting PKU463 for it, and it leaves the internal RPC map, where calling it would have failed with `MissingSchemaError`. Its body is still checked like any function.
