---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Declare typed relationships with `defineGraph` from `@pikku/core/graph`. Bind the injected `graph` service to an authorized scope to connect nodes, remove edges and traverse either direction. Local projects requesting the service use process-local memory unless the host supplies a provider.
