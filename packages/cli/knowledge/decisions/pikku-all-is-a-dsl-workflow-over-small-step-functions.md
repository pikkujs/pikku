---
type: decision
title: pikku all is a DSL workflow over small step functions
description: allWorkflow is a pikkuWorkflowFunc, so what the config and the inspector state decide is read by probe steps and the body only branches on their results
tags: cli, workflow, dsl, codegen
---

# pikku all is a DSL workflow over small step functions

`allWorkflow` is no longer a `pikkuWorkflowComplexFunc`. Its body is compiled
into a graph, so it holds only control flow and expressions over step results;
every read of the config, the filesystem or the inspector state is a step in
`src/functions/workflows/all.steps.ts`.

```decision
chosen: The body asks first and branches after. `pikkuAllPlan` returns what the
  config fixes for the whole run (addon or not, which optional passes run, the
  generated files the final bootstrap imports); `pikkuAllProbe*` steps answer
  what is only true at that point of the run (is `.pikku` empty, which scaffold
  files are missing, did the first build create the RPC internal map). An inline
  `workflow.do(name, async () => ...)` became a named function, and the
  type-check and backend passes throw from inside their step with `retries: 0`.
rules-out:
  - Reading `config` or calling `existsSync` in the body, which the DSL refuses
  - A probe's answer cached in the plan: some answers change as the run writes
  - Returning an InspectorState from a step (a step result is retained for the
    life of the run, and a state pins a whole ts.Program)
because: One engine runs every workflow, and the CLI is the workflow whose
  output every other project depends on, so it cannot be the one the compiler
  skips.
```

## Shapes the compiler needs

Two things about the compiled graph shaped the body, and both look like
compiler gaps rather than rules:

- A step's name is its node id. Two steps with the same name collapse into one
  node, whichever arm they sit in, and the run ends at the second one's missing
  `next` without an error. Keep every `workflow.do` name unique (a test checks
  this).
- An `if` whose last statement is another `if` leaves the inner arms with no
  `next`, so the run ends there. Hoist the inner condition out
  (`if (agents && plan.scaffoldAgent)`), or assign to an outer `let` inside the
  arm and branch on it afterwards.

`const [a, b] = await Promise.all([...])` must bind every step, so unused
results are named with a leading underscore.

## What stayed the same

`pikku all` writes the same `.pikku` tree, scaffolds and console output as the
complex workflow did, cold and on a second run, for an app, an addon and a
project that fails its `--tsc` gate. Only the step names in `PIKKU_TIMING`
changed where a name had to become unique.
