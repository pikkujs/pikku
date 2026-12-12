---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/harness': patch
'@pikku/test': patch
'@pikku/skills': patch
---

`pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. `@pikku/harness`'s `runHarness` now takes a `HarnessWorkflowWire`, a wire whose `do` takes a closure, which a run extension has to provide. See `docs/MIGRATION.md`.
