---
type: decision
title: A run loads its owner's session every time it executes
description: Every execution reloads the human session or verifies the stage-local automation binding and live grants
tags: workflow, authorization, session
---

# A run loads its owner's session every time it executes

A human-owned workflow run stores the user id that started it
([[workflow-queued-steps-rehydrate-their-session-from-the-run-wire]]). Every
time the run executes (the DSL pass, a graph step, a child run, an async
resume) the engine hands the function that id, and `runPikkuFunc` loads the
session from `sessionStore` and runs the full checks against it: `auth`,
scopes, feature flags and permissions. A permission or scope revoked while the
run is in flight refuses its next execution. That costs a session lookup per
execution, which is accepted.

There is no check at the start. A function is responsible for itself: whoever
calls it, `runPikkuFunc` judges `auth`, scopes, permissions and input when it
runs. So a refused start leaves a failed run row, a queued start answers 200
with a run id, and the refusal shows when the run executes. The read route
answers 401 or 403 for a run nobody may read.

A scheduled run stores the stage user ID in `pikkuUserId`. Its existing trigger
type and ID identify the schedule. Child workflows keep their parent run link
and the same user ID. On resume the auth provider looks up that ID, and the
runtime checks current grants and the original schedule binding. Replacing the account cannot transfer queued work to a different user.
Only the resulting session reaches application code. The run stores no
account name, session, credential or scope list.

Human-owned runs have no fallback for an app with no session store. A run with an owner
whose work needs a session stops with `workflows that need a session require a
sessionStore`. Use a store, for example `KyselySessionStore` from `@pikku/kysely`, `RedisSessionStore` from `@pikku/redis`, or `MongoDBSessionStore` from `@pikku/mongodb`. `InMemorySessionStore` from `@pikku/core/services` is for local, single-process use only. (`@pikku/better-auth` exports no `SessionStore`.) No stand-in
session is built from the user id.

**What this rules out:** a pre-check made on the workflow's behalf by a route or
by application code, a marker on the run row saying the start was checked,
a child that inherits its parent's checks, and a session built from `userId`
alone.
