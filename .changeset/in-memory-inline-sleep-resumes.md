---
'@pikku/core': patch
---

An inline workflow run on `InMemoryWorkflowService` with no queue service now continues after a `workflow.sleep` (or an answered approval) instead of staying `running` forever.
