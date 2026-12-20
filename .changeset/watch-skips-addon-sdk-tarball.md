---
'@pikku/cli': patch
---

The watcher and `pikku check` no longer count an in-repo addon's packed SDK tarball (`*.sdk.tgz`) as a source change. `pikku all` repacks it on every run, so `pikku check` woke the watcher after each result and the two kept each other running until the check timed out.
