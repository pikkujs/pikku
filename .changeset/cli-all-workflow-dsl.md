---
'@pikku/cli': patch
---

`pikku all` no longer runs as a `pikkuWorkflowComplexFunc`. `allWorkflow` is a `pikkuWorkflowFunc` whose steps are named functions, with the config and inspector reads that lived in its body moved into `pikkuAll*` step functions. The generated `.pikku` output, the scaffolds and the console output are unchanged.
