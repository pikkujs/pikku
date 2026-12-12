---
type: decision
title: A workflow runs only from its compiled graph; there is no complex workflow
description: pikkuWorkflowComplexFunc is removed, a workflow meta without a graph fails when it starts, and the one thing that still needs a closure for a step, a harness run, gets it from a run extension
tags: workflow
---

# A workflow runs only from its compiled graph; there is no complex workflow

Decided 2026-12-12 by the owner. A workflow is a `pikkuWorkflowFunc` compiled
to a graph, a `pikkuWorkflowGraph`, or a `pikkuScenario` compiled to a graph.
The runtime runs the graph and nothing else.

```decision
chosen: runWorkflowPass runs runCompiledWorkflow (DSL, scenario) or the walker
  (graph), and a workflow meta with no nodes fails with PikkuMissingMetaError
  when its pass starts. pikkuWorkflowComplexFunc, the 'complex' source, the
  `dsl` field of workflow meta, InlineStepMeta, the 'inline' graph flow and the
  `workflow.do(name, fn)` overload are removed; the compilers refuse a call to
  pikkuWorkflowComplexFunc with PKU643.
rules-out:
  - Falling back to the TypeScript body (runPikkuFunc) when a workflow has no
    graph: it hid a missing compile step, and a body that is not in the graph
    cannot be replayed against a changed definition or shown in the console
  - A closure as a workflow step: a step names a function, so its work is
    registered, typed, retried and traced like any other function
because: One execution model is one thing to prove. The old fallback was the
  only way a body could run, and every guarantee the engine makes about
  versions, replay and the graph view stopped at a complex workflow.
```

A stored run version whose `source` is `'complex'` (a run started before this)
cannot be resumed on another definition; `resolveVersionFallback` fails it with
`VERSION_CONFLICT`, as it does for any kind of workflow that no longer exists.

## What still runs a closure

The engine keeps `inlineStep`: `workflow.milestone` is one, and a run extension
is handed it (`WorkflowRunEngine.inlineStep`). `@pikku/harness`'s `runHarness`
records every agent turn, gate run and commit as an inline step, so it needs a
wire whose `do` takes a closure (`HarnessWorkflowWire`). Its host is a run
extension, the way the scenario service hosts a scenario's steps: a harness
workflow compiles to a graph of one `wireCall` to `runHarness`, and
`harnessRunExtension` adds that method to a wire only when the workflow's graph
names it in `wireMethods` (core hands an extension the workflow's meta for that,
and knows nothing of harnesses). See
`packages/harness/knowledge/decisions/a-harness-run-is-a-compiled-workflow-hosted-by-a-run-extension.md`.

## Tests

An engine test that needs a TypeScript body to drive step semantics registers a
one-node graph whose node is a `wireCall` to `runBody` (`defineBodyWorkflow` in
core's `test/support/body-workflow.ts`, and the copy in `@pikku/test`). The
graph is real, so the pass is the production one; the body is test scaffolding.
