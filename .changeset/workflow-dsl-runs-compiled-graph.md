---
'@pikku/core': patch
---

A `pikkuWorkflowFunc` workflow now runs from its compiled graph instead of its TypeScript body, through the same workflow wire, so steps, retries, queued steps, child workflows and suspension behave as before. Workflows with an approval gate still run their body until approval schemas are compiled.
