---
'@pikku/cli': patch
---

`--platform-services` no longer refuses a module that imports `@pikku/core` for its types alone just because another copy of core resolves from where the module sits. A module is refused only when a bundle of it would actually include a second `@pikku/core`. Pikku Studio's inbox module was refused this way, so a project Studio started on CLI 0.12.221 or later could not run `pikku dev`.
