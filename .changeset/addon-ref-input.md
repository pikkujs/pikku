---
'@pikku/core': patch
---

Judge a `ref('ns:fn')` wiring by the addon function's own input schema. It fell back to the generated JSON Schema, which turned top-level `date-time` strings into `Date`s and then refused them.
