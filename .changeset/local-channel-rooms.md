---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/websocket': patch
'@pikku/skills': patch
---

Add authenticated room membership to local WebSocket channels. Return the configured cache in singleton services. Declare rooms with `defineRoom`, opt in with `wireChannel({ rooms })`, and join from the generated WebSocket client. Membership follows the channel heartbeat and rechecks access on reconnect. Run `pikku all` after upgrading.

Rooms have their own local EventHub. Keep all members of a room on the same server. Application subscriptions and relay configuration stay unchanged.
