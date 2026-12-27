---
type: decision
title: A harness run is a compiled workflow of one wire call, hosted by a run extension
description: pikkuHarnessWorkflowFunc compiles to a graph that calls runHarness on the run's wire; harnessRunExtension provides it, only to a workflow whose graph names it, and records each closure as an inline step
tags: [harness, engine, workflow]
---

# A harness run is a compiled workflow of one wire call, hosted by a run extension

Decided 2026-12-12, when `pikkuWorkflowComplexFunc` was removed
([[a-workflow-runs-only-from-its-compiled-graph]]). A harness run used to be the
body of a complex workflow: `runHarness` ran inside it and recorded every agent
turn, gate run and commit as an inline `workflow.do(name, closure)` step. The
runtime now runs only compiled graphs, and a closure is not a step.

```decision
chosen: A harness workflow is declared with `pikkuHarnessWorkflowFunc({ harness })`,
  which has no body. The inspector compiles it to a graph of one `wireCall` node,
  method `runHarness`, arguments the harness name and the run's input, and lists
  the method in the graph's `wireMethods`. `harnessRunExtension(setup)` is a run
  extension that adds `runHarness` to a workflow wire only when the workflow's
  meta names it among its `wireMethods`, builds the run's options with `setup`,
  and runs the engine on a `HarnessWorkflowWire` whose `do(name, closure)` calls
  the engine's `inlineStep`.
rules-out:
  - A harness-shaped node kind or source in core: the node is the generic
    `wireCall` the scenario API already uses, and core only checks that the graph
    declared the method and the run's extension provided it
  - Putting the run's options (the agent, the tools, `markDone`) in the graph:
    they are closures and secrets the host owns, so `setup` supplies them and the
    graph carries only data
  - Any other workflow reaching `runHarness`: the compilers emit the call only for
    this wrapper, and the extension gives the method only to a graph that names it
because: The closures are the point of the engine (a replay finds the agent turns
  and commits a killed run already made), so they stay inline steps of the run;
  what changed is who may run them, which is now the host that installed the
  extension.
```

`inlineStep` memoises by step name, so a resumed run replays the closures it
already ran as recorded results and goes on from the first one it did not.
`harness-run-restart.test.ts` kills a run mid-way in a second process and
resumes it on this host.

The host is the app's: it calls `service.addRunExtension(harnessRunExtension(setup))`
and starts the run with the wire `{ type: HARNESS_RUN }`. `verifiers/harness`
does this against the graph `pikku` compiled.
