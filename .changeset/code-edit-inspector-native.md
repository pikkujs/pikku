---
'@pikku/code-edit': minor
---

`@pikku/code-edit` depends on `@pikku/inspector` (`@pikku/inspector/native`) instead of `@pikku/inspector-go`. It runs whichever native inspector binary the host configured with `setInspectorBinary`, which the host gets from `@pikku/inspector-go` or `@pikku/inspector-rs`.
