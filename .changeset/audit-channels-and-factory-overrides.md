---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Wire services now reach every function that needs them:

- An audited function on a channel builds its own wire services, instead of reusing the ones built for the connection, so its database writes are recorded.
- A function that reads a service `createWireServices` can return now runs the factory, even when that service is also a singleton.
- `audit` set through a spread is now detected.

Run `pikku all` again to update the generated metadata.
