---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/test': patch
'@pikku/websocket': patch
'@pikku/ws': patch
'@pikku/bun-server': patch
'@pikku/uws-handler': patch
'@pikku/skills': patch
---

Enable native heartbeat on local WebSockets by default. Set heartbeat to false to opt out. Set resume to true for authenticated logins with a stable sessionId and sessionStore. Apply the migration for the existing channels table before upgrading SQL channel stores. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
