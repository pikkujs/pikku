---
'@pikku/core': patch
'@pikku/inspector-go': patch
---

DSL workflows may declare variables inside blocks (`const r = await workflow.do(...)` inside an `if`, a loop or a `try`), and a parallel loop body may choose its one step per item with `if` or `switch`.
