---
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/skills': patch
---

The Slack messaging adapter now ships in `@pikku/addon-slack`. Import `SlackMessagingAdapter` and its helpers from `@pikku/addon-slack/messaging`. `pikku update --update` moves the dependency and the imports from `@pikku/gateway-slack`, and drops the old dependency when the addon is already declared.
