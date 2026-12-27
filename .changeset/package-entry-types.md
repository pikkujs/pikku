---
'@pikku/cli': patch
---

Generated types import a type from a workspace package through the entry that is its file (`@acme/lib/library`), instead of a relative path into that package's `dist`, which stopped resolving once the generated files were copied and silently turned the type into `any`.
