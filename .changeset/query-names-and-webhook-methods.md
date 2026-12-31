---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/react-email': patch
---

A request handed to Better Auth keeps query names with a dot, such as `openid.mode`, and every value of a repeated name; the first arrived as `[object Object]`, the second joined with commas. A webhook source with several methods is recognised, so `incomingWebhookService` is created for it. `pikku-react-email watch` keeps running when the messages folder cannot be watched.
