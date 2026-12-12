---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/core': patch
'@pikku/inspector': patch
---

DSL workflows: a step result bound to a `let` is written to workflow state by an explicit `outputState` on the node, declarations are keyed per scope, and the graph-to-DSL generator prints both
