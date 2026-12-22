---
'@pikku/core': patch
---

A workflow run with an owner no longer demands a `sessionStore` when its work needs no session. A DSL or graph workflow declared `auth: false` now runs without a store, and so do sessionless steps and graph nodes inside it. Before, any run with an owner and no store failed, so workflows started by a signed-in user never ran on deploys without a core `sessionStore` (#2841). A step that needs a session still fails closed with `MissingSessionError` and reloads its owner's session on every execution. A workflow that needs a session is still refused before it runs. The decision doc now says a run loads its owner's session every time it executes work that needs one.
