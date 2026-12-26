---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely': patch
'@pikku/test': patch
'@pikku/skills': patch
---

A temporal graph can take a node out of its history: `graph.<name>.anonymise(scope, node)` replaces its ID with a random one and keeps every record, and `graph.<name>.erase(scope, node)` deletes every record to or from it. A custom `TemporalGraphStore` must now implement `anonymise` and `erase`.
