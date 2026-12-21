---
'@pikku/deploy-serverless': patch
---

The generated `serverless.yml` runs functions on Node 26, the current LTS, which Lambda supports since 20 November 2026. It named Node 20, which AWS deprecated on 30 April 2026. Pikku's packages need Node 24 or later.

Lambda on Node 24 and later does not run handlers that finish through a callback. Pikku's handlers are async and need no change. If you deploy handlers of your own that take a `callback`, make them async first.
