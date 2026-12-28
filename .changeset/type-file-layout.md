---
'@pikku/cli': patch
---

`pikku validate` reports a `.d.ts` file in `src` that is outside a `types` folder. Generated ones are left alone. A new backend gets its `application-types.d.ts` in `types`.
