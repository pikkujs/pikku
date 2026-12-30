---
type: decision
title: A run loads its owner's session every time it executes
description: Every execution of work that needs a session reloads the human session or verifies the stage-local automation binding and live grants; sessionless work runs without a store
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

Human-owned runs have no fallback for an app with no session store, but only
work that needs a session needs one. The run's own work decides:

- A workflow, DSL or graph, declared `auth: false` runs without a store.
- A step or graph node whose function is a `pikkuSessionlessFunc` runs without a
  store, even in a run with an owner. It needs no session; without a store it is
  handed none. (With a store, `resolveSession` still loads the owner's session
  for it.) `auth: false` on a `pikkuFunc` does not make it sessionless: see
  [auth: false on a session function](auth-false-on-a-session-function-warns-and-still-requires-one.md).
- A step that runs an agent is called as the run's owner. Its session service
  holds the session resolved for this execution or the owner's from the store,
  and `getCredential` reads the owner's credentials. An agent that needs a
  session is refused when there is none. An `auth: false` agent then runs as an
  anonymous caller, so it does not keep a thread between runs. A tool that sets
  the session changes it for that agent run only, never in the store.
- A workflow that needs a session (`auth` unset or `true`) stops with
  `workflows that need a session require a sessionStore` before it runs.
- A step that needs a session, in a run with an owner and no store, stops with
  `MissingSessionError` from `runPikkuFunc`, which finds no session to load.
  The step body never runs and the run settles as failed.

A step that needs a session still reloads the owner's session on every
execution. It is never handed a session from the pass or from whoever started
the run: when the run has an owner, the step's wire always sets `session`, to
`undefined` if need be. `getSession` returns the session the step runs with, with
live scopes already refreshed, or else the one resolved for this execution (a
service account's, which is never in the store) or the owner's from the store.
`setSession`, `setInitialSession`, `clearSession` and `hasSessionChanged` are not
offered. So a session or session accessor the starter's wire carried (an inline
run with no queue) cannot pass through. The step engine makes no store check of
its own: it leaves that judgment to `runPikkuFunc`,
which fails closed. Use a store, for example `KyselySessionStore` from
`@pikku/kysely`, `RedisSessionStore` from `@pikku/redis`, or `MongoDBSessionStore` from `@pikku/addon-mongodb/services`. `InMemorySessionStore` from `@pikku/core/services` is for local, single-process use only. (`@pikku/better-auth` exports no `SessionStore`.) No stand-in
session is built from the user id.

**What this rules out:** a pre-check made on the workflow's behalf by a route or
by application code, a marker on the run row saying the start was checked,
a child that inherits its parent's checks, and a session built from `userId`
alone.
