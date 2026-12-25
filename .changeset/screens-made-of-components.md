---
'@pikku/cli': patch
'create-pikku': patch
---

Lint rules that keep screens made of the component library. `lint.enforceBlocks` rejects a hand-made `<button>`, `<input>`, `<select>` and other controls, and `lint.enforceBlockLook` warns about elements and library components given a look of their own. An `own-part: <reason>` comment allows one, and the `ownParts()` plugin from `@pikku/cli/vite` lists every reason by file.
