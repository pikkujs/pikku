---
type: decision
title: A DSL workflow runs its compiled graph through the workflow wire
description: runWorkflowPass runs runCompiledWorkflow in place of the TypeScript body; the interpreter only decides which workflow.do/sleep/suspend/milestone calls happen, so memoisation, queued steps, child runs and leases are unchanged
tags: workflow
---

# A DSL workflow runs its compiled graph through the workflow wire

Decided 2026-12-11 (DEV-258). The goal is one execution model: the runtime
runs compiled graphs and knows nothing of how a workflow was written.

`runWorkflowPass` (with `dslPassBody`) calls `runPikkuFuncWithBody` with
`runCompiledWorkflow` (`graph/workflow-interpreter.ts`) as the body, so the
session, permissions, middleware and input schema still apply exactly as for
`runPikkuFunc`. The interpreter walks the compiled nodes and makes the same
wire calls the TypeScript body would have made: `workflow.do` for rpc nodes,
`sleep`, `suspend`, `milestone`. Variables (`state`) and step results
(`step`) live in memory for the pass and are recomputed on every replay from
the memoised step results, so nothing new is stored.

```decision
chosen: An interpreter on the existing workflow wire. Later, pikkuWorkflowGraph
  moves onto the same interpreter and graph-runner.ts is deleted.
rules-out:
  - Teaching graph-runner.ts loops, variables and runner-level sleep: new
    runtime semantics that would each need to be built and proven
  - Lowering DSL into graph-runner primitives at compile time: loop bodies and
    nested loops do not map onto per-node forEach
because: The wire already owns durability (step memoisation, queued steps,
  child runs, leases, recovery). Driving it from the graph changes which calls
  happen, never how a call behaves, and a replay walks the graph over memoised
  results with no user code.
```

## Parallel loops

A parallel body is one step per item. Assignments after it (`count++`,
`ids.push(r.id)`) are applied once per item **in item order** after every
step finished. JavaScript would apply them in completion order, which no run
can rely on.

## Approval gates

An approval's schema is a Standard Schema value, which a graph cannot hold.
The schema must be an exported module-level const. The inspector writes its
key (`<module path>#<exported name>`) on the approval node as `schemaKey`, and
generated code imports it and calls `addWorkflowApprovalSchema(key, schema)`.
The interpreter then validates with the real schema, so refinements and
transforms apply exactly as they do for a function's own input schema
(`function-runner.ts`). A JSON Schema copy was rejected for that reason.

## try/catch

A `try` node runs its try chain and, on an error, its catch chain with the
error bound as `{ name, message, code }` under the catch variable. It catches
what JavaScript would: a step that failed after its retries, a `fail` node, an
expression error. It never catches how the run pauses, suspends, stops or
ends (`WorkflowAsyncException`, `WorkflowSuspendedException`,
`WorkflowCancelledException`, `WorkflowDispatchException`, lease and
supersede errors, a child-run start, a `return`); those pass straight
through. A failed step's error is rebuilt from the stored step on replay, so
the catch sees the same fields on every pass. Because the catch is ordinary
interpreter control flow over wire calls, it needs nothing from the graph
runner's `recover`.
