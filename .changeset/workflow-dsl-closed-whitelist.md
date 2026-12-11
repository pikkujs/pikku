---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A `pikkuWorkflowFunc` body that uses anything outside the workflow DSL (a call to a helper function, an unknown name, `while`, `break`, `JSON`, a service, ...) now fails the build with PKU641 and says how to fix it, instead of compiling to a graph that silently drops or guesses that part.
