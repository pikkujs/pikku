---
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
'@pikku/deploy-cloudflare': patch
'@pikku/cloudflare': patch
---

`pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a Worker stops after the event that woke it. `pikku deploy plan` and `apply` warn when a project deploying to Cloudflare wires a `wireTriggerSource` that has consumers, since Cloudflare has no trigger worker and the source never starts. The Cloudflare docs and the trigger, deploy and build skills now carry a table of what runs on Workers.
