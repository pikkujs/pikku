---
'@pikku/openapi-parser': patch
---

Keep the shape of every schema in an OpenAPI spec. Null inside lists and unions, `allOf`, several types at once and very large schemas used to become `z.any()` or `z.unknown()`; they are now written out, and data the spec really leaves open is `z.json()`.

A large shared schema has an id, so its JSON Schema holds the shape once instead of a copy wherever it is used.
