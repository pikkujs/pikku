---
'@pikku/core': patch
'@pikku/harness': patch
'@pikku/cli': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A harness workflow can run as a step of another workflow, and `pikkuWorkflowFunc({ queue: { batchSize } })` sets the worker config of that workflow's orchestrator queue
