---
'@pikku/cli': patch
---

Fix the classification verifier to expect `z.coerce.date()` for date columns, as #2648 changed the generator to emit.
