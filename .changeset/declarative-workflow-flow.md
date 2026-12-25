---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/addon-flow': patch
'@pikku/n8n-import': patch
'@pikku/deploy': patch
'@pikku/skills': patch
'@pikku/test': patch
---

Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
