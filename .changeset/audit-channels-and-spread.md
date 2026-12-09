---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Audited functions now get their wire services:

- On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
- A service the factory was handed, such as a singleton, is no longer closed after the call.
- `audit` set through a spread is now detected.

Run `pikku all` again to update the generated metadata.
