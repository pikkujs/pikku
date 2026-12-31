---
'@pikku/deploy-standalone': patch
---

An app that runs `@pikku/inspector` builds as a standalone executable. The inspector's native module, `@ast-grep/napi`, stays an import for `bun build --compile`, which embeds it.
