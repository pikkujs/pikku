---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
---

PKU463 (a function contract names a schema that was never generated) is now a critical diagnostic, so `pikku all` exits nonzero instead of printing an error and finishing. Calling such a function throws `MissingSchemaError` at runtime, so the build is where it has to stop.
