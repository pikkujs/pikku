---
'@pikku/schedule': patch
---

Preserve the caller's session and trace when a delayed in-memory RPC runs. Scheduling now snapshots the input and session with `structuredClone`, so they must support structured cloning. Inspecting or changing a task's original data no longer alters a pending call.
