---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/kysely-postgres': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/test': patch
'@pikku/addon-admin': patch
---

Workflow summary for consoles: `WorkflowRunService.getWorkflowSummary({ since })` returns per-workflow run counts by status since a date, runs running now, the latest start, the top failed steps, slow running runs and approximate storage, all from indexed queries and write-time counters. `clearRuns` deletes a workflow's finished runs older than a date, and `recountStorage` backfills the storage counters. The admin addon exposes them as `getWorkflowSummary`, `clearWorkflowRuns` and `recountWorkflowStorage`. Kysely stores keep the counters in a new `workflow-storage` schema; run `pikku db generate` and `pikku db migrate` to create it.
