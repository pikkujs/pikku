---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A DSL workflow ending in `return await workflow.do(...)` returns that step's result again. Since workflows run from their compiled graph, the returned step compiled to a plain step and the workflow's output was `undefined`.
