---
'@pikku/cli': patch
---

`pikku dev` no longer runs codegen over and over in a project with translated emails. Each pass compiles the emails package's messages, which rewrites inlang's cache (`project.inlang/cache`), and the watcher took that for an edit. It now skips the cache; `project.inlang/settings.json` still counts.
