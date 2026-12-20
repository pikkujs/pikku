---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

PKU492 no longer reports the places a function written inline in a wiring says `unknown` in its own input or output. Pikku's generated webhook source routes and worker are inline and take `unknown` input by design, so every app with a `wireTriggerWebhookSource` failed `pikku all --failOnError`, and with it publishing.
