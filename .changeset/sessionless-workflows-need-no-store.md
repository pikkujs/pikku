---
'@pikku/core': patch
---

A workflow run with an owner no longer demands a `sessionStore` when its work needs no session. A DSL or graph workflow declared `auth: false` now runs without a store, and so do sessionless steps and graph nodes inside it. Before, any run with an owner and no store failed, so workflows started by a signed-in user never ran on deploys without a core `sessionStore` (#2841). A step that needs a session still fails closed with `MissingSessionError` and reloads its owner's session on every execution. A workflow that needs a session is still refused before it runs. The decision doc now says a run loads its owner's session every time it executes work that needs one.

A step of a run that has an owner no longer inherits the session of whoever started the run. With no queue (an inline run), the step's wire carried the starter's session, so a step that needs a session could run with no store, and after a store change it ran with a stale session. The step wire now always sets `session` for an owned run, to `undefined` when there is none, so the function runner loads the owner's current session or refuses. Its `getSession` now reads the owner's session from the store, and `setSession`/`clearSession` are no longer the starter's.
