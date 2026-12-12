---
'@pikku/inspector': patch
---

`graphToDslWorkflow` and `graphToWorkflowCode` write a compiled DSL workflow or scenario graph back as the `pikkuWorkflowFunc` or `pikkuScenario` source that compiles to it, and refuse (`GraphNotStructuredError`, `GraphToDslError`) a graph the compiler could not have produced or a node with no DSL construct. `printWorkflowExpression` prints an expression tree as TypeScript. `SerializedWorkflowGraph` gains the `expose` and `auth` it already carried.
