---
'@pikku/cli': patch
---

`pikku all` now stops, before generating anything, when your source still imports something a codemod would move or rename, and names the files and `pikku update --update` as the fix. Generated `*.gen.ts` files are not checked, since `pikku all` writes them again.
