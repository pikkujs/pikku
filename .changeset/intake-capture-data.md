---
'@pikku/cli': patch
---

`pikku changes file --plan-id <id>` files a plan once: each body ends with a `Plan-Id: <id>/<ref>` line, found in a queue of any length, and a rerun files only what is missing. (`--checked` is accepted and does nothing now.)
