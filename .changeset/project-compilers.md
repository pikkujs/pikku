---
'@pikku/core': patch
'@pikku/cli': patch
---

Export a named `pikkuCompiler` from `*.compiler.ts` to generate project source before inspection or consume the inspected metadata afterwards. The new `@pikku/core/compiler` entry also exports `defineCollections` and `pikkuCheck`. Existing collections keep their generated paths and existing scaffold settings continue to apply.
