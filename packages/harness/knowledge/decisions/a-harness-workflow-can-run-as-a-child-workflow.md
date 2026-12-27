---
type: decision
title: A harness workflow can run as a child workflow
description: runHarness accepts a wire the run extension built for a harness workflow as well as a run started with the harness wire type, so a DSL workflow can use a harness workflow as a step
tags: [harness, engine, workflow]
---

# A harness workflow can run as a child workflow

`runHarness` used to refuse every run whose own wire type was not `harness`. Core
starts a child workflow with the wire `{ type: 'workflow' }`
(`workflow-child-step.ts`), so a `pikkuHarnessWorkflowFunc` used as a step of a
DSL workflow failed with "runHarness runs only in a harness run".

```decision
chosen: The guard's intent is that the engine never runs outside a harness
  workflow, and the run extension already enforces that: it builds the
  `HarnessWorkflowWire` only for a workflow whose graph names `runHarness` among
  its `wireMethods`. That wire now carries `harnessWorkflow: true`, and
  `runHarness` accepts either a run started with `{ type: 'harness' }` or a wire
  carrying the marker.
rules-out:
  - Core keeping a `harness` wire type for a child of a harness workflow: core
    would need to know which workflows are harness workflows, which is the
    reverse of the layering (harness declarations live outside core)
  - Dropping the guard: a body calling `runHarness` with a hand-built wire, or in
    a run of some other workflow, must still be refused
because: The marker is set in one place, by the extension, only after the
  `wireMethods` check, so it says what the wire type used to say without being
  tied to how the run began.
```

A run of a non-harness workflow never gets the marker, so the refusal holds for
it; `test/engine/child-run.test.ts` pins both.
