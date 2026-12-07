---
'@pikku/react-email': patch
---

`@pikku/react-email/messages` exports `compileMessages(root, outdir?)`, the paraglide compile that `pikku-react-email build`, `compile` and `watch` run, so a preview server or a starter script no longer copies it. `@inlang/paraglide-js` is an optional peer dependency.
