---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
'@pikku/gateway-slack': patch
'@pikku/inspector': patch
---

Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate gateway imports and recognized handler references, then run `pikku all`.
