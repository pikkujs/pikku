---
'@pikku/deploy-serverless': patch
---

The generated `serverless.yml` runs functions on Node 24, the version Pikku's packages need. It named Node 20, which AWS deprecated on 30 April 2026.

Lambda on Node 24 does not run handlers that finish through a callback. Pikku's handlers are async and need no change. If you deploy handlers of your own that take a `callback`, make them async first.
