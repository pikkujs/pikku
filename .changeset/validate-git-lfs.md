---
'@pikku/cli': patch
---

`pikku validate` checks Git LFS: binary files outside LFS or committed as plain content, missing setup, and unfetched pointer files. All are warnings or notes on a plain run, so an upgrade fails no build; an unfetched pointer is an error with `--strict`, and `validate.rules` changes any of them.
