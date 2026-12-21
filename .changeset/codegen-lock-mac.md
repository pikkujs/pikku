---
'@pikku/cli': patch
---

On macOS, stopping `pikku scenario mutate` while it generates code no longer waits up to five minutes for a codegen run that was already killed.
