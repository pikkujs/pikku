---
'@pikku/inspector-go': patch
---

A ternary (`a ? b : c`) is allowed in `pikkuWorkflowFunc` workflows; it compiles to an expression tree instead of failing the build with PKU641.
