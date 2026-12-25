---
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

`pikku all` now fails on what `pikku validate` used to report about a project's structure (PKU467): missing `@pikku/core` or zod, misplaced scaffolds, split package identities and unexported workspace subpaths. It warns about the layout.
