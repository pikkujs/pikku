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

`pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.
