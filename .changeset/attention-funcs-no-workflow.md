---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/addon-admin': patch
---

Attention funcs run as plain function calls instead of persisted workflow runs. A check is tried 3 times, 1s apart, then its result (or `failed`) is stored; no `attention.<widget>` workflow is registered and no run history is kept, so a `1m` schedule no longer creates thousands of workflow runs an hour. A scheduled tick skips a project and widget whose previous check is still running in the same process. `refreshAttention` no longer needs the `workflowService`.
