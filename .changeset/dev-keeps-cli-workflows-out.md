---
'@pikku/cli': patch
---

`pikku dev`, `serve` and `scenario` no longer leave the CLI's own `allWorkflow` and `ciWorkflow` in the hosted app's workflow state, which made core warn about missing per-workflow orchestrator queues.
