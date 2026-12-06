---
'@pikku/cli': patch
---

`pikku validate` now rejects an app source file that imports a generated `.pikku` folder by relative path (`../../.pikku/db/zod.gen.js`). The folder is git-ignored, so such an import type-checks where codegen has run and breaks on a clean checkout; import it through `#pikku/...` instead.

The check reads static imports and `export ... from`; a dynamic `import()` is not scanned yet, because the inspector's specifier reader (`packages/inspector-go`) does not return it.
