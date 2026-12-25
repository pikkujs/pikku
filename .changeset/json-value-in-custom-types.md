---
'@pikku/inspector': patch
---

The generated custom types file imports `JSONValue` when a contract names it and the project does not, so the generated types compile.
