---
'@pikku/core': patch
'@pikku/cli': patch
---

`pikku dev` no longer answers "Function not found" for a new function after it regenerated `.pikku`. The hot reloader's file watcher can miss a change (recursive `fs.watch` on macOS, or a busy machine), so the function was listed but never imported until a restart. After each codegen pass the dev server now imports every function codegen registers that the process has not loaded (`importMissing` on the reloader handle).
