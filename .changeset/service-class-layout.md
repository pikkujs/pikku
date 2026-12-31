---
'@pikku/cli': patch
'@pikku/openapi-parser': patch
---

`pikku validate` reports a class outside `src/services/<name>.service.ts`, the way it already does for functions, agents and permissions. Error classes and React components are left alone. `pikku new addon` writes its API service there.
