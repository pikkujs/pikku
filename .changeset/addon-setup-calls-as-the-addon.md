---
'@pikku/core': patch
---

Give an addon its own `wire.rpc` before its function runs. Its middleware, permissions and `createWireServices` got the one of whoever called the addon, and could call the application's functions and addons it does not list in `uses` with it. An addon's function that a route reaches directly is now held to `uses` as well: a call to an addon it does not list there is refused, as it already was everywhere else.

The application's own middleware and wire services keep the `rpc` the call came with.
