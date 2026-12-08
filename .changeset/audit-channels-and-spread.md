---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Audited functions now get their wire services:

- An audited function on a channel builds its own wire services, instead of reusing the ones built for the connection, so its database writes are recorded.
- A service the factory was handed, such as a singleton, is no longer closed after the call.
- `audit` set through a spread is now detected.

Run `pikku all` again to update the generated metadata.
