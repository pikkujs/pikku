---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/websocket': patch
'@pikku/skills': patch
---

Add authenticated room membership to local WebSocket channels. Return the configured cache in singleton services. Declare rooms with `defineRoom`, opt in with `wireChannel({ rooms })`, and join from the generated WebSocket client. Membership follows the channel heartbeat and rechecks access on reconnect. Run `pikku all` after upgrading.

Room subscriptions use a separate internal EventHub. Trusted relays can opt in with `internalTopics: ['rooms/${string}']`. Relay backends now receive `app/` and `internal/` prefixes on wire topics and subscription patterns. Upgrade all hosts on a relay together. Application publishers and subscribe functions keep their existing topic names.
