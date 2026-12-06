---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/addon-admin': patch
---

Attention funcs run as plain function calls instead of persisted workflow runs. A check is tried 3 times, 1s apart, then its result (or `failed`) is stored; no `attention.<widget>` workflow is registered and no run history is kept, so a `1m` schedule no longer creates thousands of workflow runs an hour. A try that hangs is cut off after the `every` interval (at most 5 minutes) and counts as a failure. A scheduled tick checks at most 4 projects at once and skips a project and widget whose previous check is still running in the same process. `refreshAttention` no longer needs the `workflowService`. The tries, the delay between them, the timeout cap and the tick concurrency are variables (`ATTENTION_CHECK_RETRIES`, `ATTENTION_RETRY_DELAY_MS`, `ATTENTION_CHECK_TIMEOUT_MS`, `ATTENTION_REFRESH_CONCURRENCY`, declared by the admin addon so they show in Studio), and a func can override the first three with `retries`, `retryDelay` and `timeout`.
