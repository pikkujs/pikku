---
'@pikku/core': patch
'@pikku/cli': patch
---

A project compiler can name the other files it reads, with `reads: ['catalogue.json']`. `pikku dev` and `pikku watch` generate again when one changes. The dev server also reloads functions when a file they import changes, including compiler output.
