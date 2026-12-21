---
'@pikku/deploy-serverless': patch
---

The generated `serverless.yml` runs functions on Node 24, the version Pikku's packages need. It named Node 20, which AWS deprecated on 30 April 2026.
