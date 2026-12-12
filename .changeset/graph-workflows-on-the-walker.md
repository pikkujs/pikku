---
'@pikku/core': patch
---

`pikkuWorkflowGraph` workflows now run on the same step engine as DSL workflows (the graph walker), and the old graph runner is gone. Behaviour that changes for a graph run:

- A node that declares no `retries` gets the engine default of 5 retries inline, as it already did queued; before, an inline node ran once.
- A join that waits on a branch that was not taken, and a fanned-out node with a recovered item and a `next`, now fail the run with `GRAPH_NODE_BLOCKED` naming the node. Before, the first left the run `running` forever and the second silently skipped its `next`.
- A queued run started at a `startNode` stays scoped to that entry node; before, the scope was dropped after the first pass and the other entry nodes fired too.
- A run whose workflow changed since it started resumes by the stored version's source: a graph version on the graph walker, a DSL version on the DSL interpreter. A DSL version used to resume through the graph runner, which skipped every flow node.
- `recover` now fires for every failing instance, including inside a loop and for each failed item of a fanned-out node, instead of completing the run early.
- A step whose RPC is not deployed is marked failed and the run suspended with `RPC_NOT_FOUND`, inline and queued, the same on the walker as it was on the runner.
- A graph node's `getState()` no longer returns the engine's internal bookkeeping keys.
