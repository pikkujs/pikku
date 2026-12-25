---
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/core': patch
---

`pikku all` now reports an import or type that does not resolve (PKU465) instead of generating `any`, and reports an input or output written as `any` or `unknown` (PKU466).
