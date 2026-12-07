---
type: decision
title: pikku all builds the project's emails package, renders every email and writes the emails meta
description: the emails step runs the package's own build script first in pikku all, renders every sample in every language, fails naming the email and language, writes .pikku/email/pikku-emails-meta.gen.json, and pikku dev runs the package's watch script
tags: cli, emails, codegen, dev
---

# pikku all builds the project's emails package, renders every email and writes the emails meta

The CLI used to know nothing about emails. It does now, on purpose: Studio's City and `pikku meta` read what the project's
emails are, the functions import the package's built output and types, and a project that forgot to build it failed in
places far from the cause.

**The step.** `pikku all` runs an `Emails` step first, before anything inspects the project (a clean checkout has no
built emails, and the functions import them). It does nothing, quietly, when the project has no `packages/emails` or the
package has no `build` script, for an addon, and when `packages/emails` is itself an addon (its
`pikku.config.json` has an `addon` key): an addon about email is not the project's emails. Otherwise:

1. The package's own `build` script runs (`bun run build` under bun, `npm run build` otherwise), so the project's Vite config
   and plugin apply. The CLI does not know how emails are built.
2. The built module (the package's `exports["."]`) must export `renderEmail({ name, locale, data })` and `samples`, the
   made-up data of each email. Every email is rendered with its sample in every language. A render that throws, or does
   not return a subject, html and text, fails the run: `The email "welcome" does not render in "de" with its sample: ...`.
3. `.pikku/email/pikku-emails-meta.gen.json` is written.

**Convention, not a config key.** The package is `packages/emails`. A key would only repeat the path every project already
uses, and the refusal of `emailTemplatesDir` points to exactly this package. A key can be added when a project needs
another path.

**The meta file.** It says what the emails are and never what they contain:

```json
{
  "package": "packages/emails",
  "templates": {
    "welcome": {
      "variables": ["appUrl", "name"],
      "locales": { "en": { "subject": "Welcome, Ada" } }
    }
  }
}
```

`variables` are the keys of the sample data. The languages are the module's `locales` export when it has one, else the
inlang project's `locales`, else `en`. The `hasHtml`, `hasSubject` and `hasText` flags are gone: they were always true.

**Why the CLI writes it, not the React package's build.** The shape depends only on the module contract above, so a renderer
that is not React writes the same file by being built. The CLI is also where `.pikku` is written, and the render check
that fails the run needs to run whatever the build tool is. `@pikku/react-email` stays a build tool.

**Nothing deletes it.** `pikku all` removes named files, never `.pikku/*`; the `email` directory is not counted as
generated output when deciding whether a first-time bootstrap is needed, so a run that stopped after this step is not taken
for a finished one.

**`pikku dev`.** It runs the emails package's own `watch` script beside the app (`pikku-react-email watch` in a project built
with `@pikku/react-email`), prefixed `[emails]`, and ends it with the process. `pikku all` has already built the package once,
and the app reads the rebuilt file on its next send, so the project needs no dev script of its own.

**What this rules out:** a project script that builds the emails before `pikku all` (a `prebuild`, a `postinstall`), the CLI
knowing React or Vite, and an email that renders in one language and not another reaching a deploy.
