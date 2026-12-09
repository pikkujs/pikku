---
'@pikku/core': patch
---

The serverless channel runner no longer sends an unregistered error's message and name to the client in production. It now follows the local runner and the HTTP handler: a registered error's message is sent, and any other error is reported as `Internal server error` with its trace id, with the real message and name shown only outside production. Before, a plain `Error` thrown in a function behind a WebSocket on Lambda or Cloudflare reached the client in production.
