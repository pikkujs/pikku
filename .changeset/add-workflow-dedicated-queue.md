---
'@pikku/core': patch
---

`addWorkflow` takes `{ dedicatedQueue: true }` to give a workflow registered at run time its own `wf-orchestrator-<name>` queue, wiring it if the workflow service already wired its queues. `declareWorkflowOrchestratorQueue` does the same on its own.
