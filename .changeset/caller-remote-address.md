---
'@pikku/core': patch
'@pikku/bun-server': patch
'@pikku/express-middleware': patch
'@pikku/fastify-plugin': patch
'@pikku/better-auth': patch
---

A request now says where it came from: `request.remoteAddress()` is the other end of the connection, on the Bun server,
Express and Fastify. The better-auth handler writes it in `x-pikku-remote-address` (`REMOTE_ADDRESS_HEADER`), replacing
anything the caller sent, so a sign-in rate limit can count by an address no client can forge.
