---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

An import of a file that codegen has yet to write, or of a file another tsconfig reads, is no longer reported as unresolved. A contract that names `JSONValue` without importing it gets its schema.
