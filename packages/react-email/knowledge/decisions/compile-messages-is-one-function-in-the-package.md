---
type: decision
title: Paraglide messages are compiled by one function, compileMessages
description: The bin, Studio's preview and a starter's script call @pikku/react-email/messages instead of each copying the compile
---

# Paraglide messages are compiled by one function

`compileMessages(root, outdir?)` in `@pikku/react-email/messages` is the one place the emails messages are compiled:
`project.inlang` into `<root>/src/paraglide` with `strategy: ['baseLocale']` and `emitTsDeclarations: true`. The
`pikku-react-email` bin (`build`, `compile`, and `watch` on every change) imports it from the built output, so a caller
that compiled the messages itself (a preview server, a starter's `i18n:compile` script) can use the same call.

- It returns `null` when `<root>/project.inlang` does not exist, so a project without messages is not an error.
- `@inlang/paraglide-js` is an optional peer, resolved from `<root>/package.json`, never bundled: the project that has
  messages owns the version. A missing package throws an error naming it.
- The locales it returns are read from the project's `settings.json`, as the compile itself returns nothing about them.
- `emitReadme` is false: the compiled folder is generated output, a README in it is noise.
- A test compares the file names with what `paraglide-js compile --strategy baseLocale --emit-ts-declarations` writes.
