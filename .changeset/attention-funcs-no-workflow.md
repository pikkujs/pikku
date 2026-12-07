---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/addon-admin': patch
---

Attention funcs run as plain function calls instead of persisted workflow runs. A check is stored as its result, or `failed` when it throws; no `attention.<widget>` workflow is registered and no run history is kept, so a `1m` schedule no longer creates thousands of workflow runs an hour. Scheduled tasks gain two generic options, applied by `runScheduledTask` for every scheduler service: `timeout` (milliseconds or a duration; the run fails and `wire.signal` aborts) and `overlap: false` (a tick is skipped, not failed, while the previous run in the same process is still running). Attention refreshes use both, check at most 4 projects at once, and leave retrying to the next tick. `refreshAttention` no longer needs the `workflowService` and runs with the app's services. The timeout cap and tick concurrency are variables (`ATTENTION_CHECK_TIMEOUT_MS`, `ATTENTION_REFRESH_CONCURRENCY`, declared in the app by `scaffold.attention` so they show in Studio), and a func can set its own `timeout`. `getAttention` and `refreshAttention` are no longer functions of the admin addon: set `scaffold.attention: true` to generate them in the app, and call them without the `admin:` prefix.
