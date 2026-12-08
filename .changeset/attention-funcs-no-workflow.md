---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/addon-admin': patch
---

Attention funcs run as plain function calls instead of persisted workflow runs, so a `1m` schedule no longer creates thousands of workflow runs an hour. A check is stored as its result, or `failed` when it throws or, on the timer, overruns, and no run history is kept.

**Action needed:** set `scaffold.attention: true` in the app's `pikku.config.json`, or attention funcs never run. It generates one timer (`pikkuAttentionRefresh`, every minute) that checks what is older than each func's `every`, `getAttention` and `refreshAttention` with `widget` typed to the declared ids, and the `ATTENTION_CHECK_TIMEOUT_MS` and `ATTENTION_REFRESH_CONCURRENCY` variables. Registering a func no longer schedules anything.

`getAttention` and `refreshAttention` are no longer functions of the admin addon: call them without the `admin:` prefix. `refreshAttention` no longer needs the `workflowService` and runs with the app's services. A func can set its own `timeout`.
