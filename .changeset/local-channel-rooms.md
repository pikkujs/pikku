---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/websocket': patch
'@pikku/skills': patch
---

Add authenticated room membership to local WebSocket channels. Declare rooms with `defineRoom`, opt in with `wireChannel({ rooms })`, and join from the generated WebSocket client. Membership follows the channel heartbeat and rechecks access on reconnect. Run `pikku all` after upgrading.
