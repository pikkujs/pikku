---
'@pikku/core': patch
---

Keep the run ID, owner, agent, thread and creation time stable when updating progress. Look up and claim pending approvals only while a run is suspended. Run state and saved grades are snapshots, so editing an input object or an inspection result cannot alter a later read. Tool arguments and score metadata stored by this provider must support `structuredClone`. Answering the last pending approval through `approveAgent` now clears it in every run state store, so a denied tool call cannot be approved later.
