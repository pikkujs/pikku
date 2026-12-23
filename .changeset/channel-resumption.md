---
'@pikku/core': patch
'@pikku/websocket': patch
'@pikku/ws': patch
'@pikku/bun-server': patch
'@pikku/uws-handler': patch
'@pikku/skills': patch
---

Enable opt-in resumption for authenticated WebSocket channels. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
