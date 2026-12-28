---
'@pikku/core': patch
'@pikku/cli': patch
---

A connector can also be published sealed. With `"addon": { "sealed": true }`, `pikku all` writes `sealed/`: all of the connector's code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. `@pikku/core/sealed` is what runs inside.
