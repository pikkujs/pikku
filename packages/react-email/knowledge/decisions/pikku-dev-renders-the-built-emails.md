---
type: decision
title: pikku dev renders the built emails and imports them again when the build changed
description: the app always renders the single built dist/index.js, a watch build keeps it current, and under pikku dev the email service re-imports it keyed on its mtime and size, so an edit shows on the next send and what is sent is what ships
tags: emails, dev, hot-reload, build
---

# pikku dev renders the built emails and imports them again when the build changed

A project imports its built emails package. Node keeps what it loaded, so an edit showed in a dev send only after the
app restarted. The app now always renders the built `dist/index.js`, in dev too, and reloads it:

- The emails build is one file (Vite, with the components bundled in, see
  [one package owns react-email](one-package-owns-react-email.md)). One file is what makes a reload possible: a new URL
  for it is a new module, with everything it needs inside.
- `pikku all` builds the package once (its own `build` script, see the CLI's note on the emails step) and `pikku dev` runs
  its `watch` script beside the app: `pikku-react-email watch`, which runs `vite build --watch`, `tsc --watch` for the
  declarations and the message compile when `messages/` changes. `emptyOutDir` stays `false`, so `dist` is never empty
  while it rebuilds. The project has no dev script of its own.
- `pikku dev` passes the logging `LocalEmailService` with a `renderTemplate`: `reloadingRender` from
  `@pikku/react-email/dev`, which stats the built file and, when its `mtime` or size changed, imports it again with them as
  a query. An unchanged file is not imported again, and a build still being written keeps the last good one. The query
  goes on a plain path: bun does not treat a `file:` URL's query as a new module. `TemplateEmailService` in `@pikku/core`
  prefers a transport's `renderTemplate` to the emails it was given, so the project's wiring says nothing about dev.
- Production never reaches the dev entry: it reads files, only the CLI's `pikku dev` imports it, and the service in core
  takes the built emails as an argument. `verifiers/emails` bundles the project for a node and a worker target and fails if
  a bundle mentions `node:fs` (worker), holds the reload, or carries any of this package.

Dev is the build, so there is no dev-versus-production parity to keep. The test that rendered both and compared them
is gone because it can no longer fail; what is tested instead is that a rebuild changes the next render, that an
unchanged build is not imported again, and that the same edit is not seen without the reload.

**Why the Vite loader was dropped.** `@pikku/react-email/dev` loaded the project's source through Vite's SSR loader on
every send and re-transformed every email module. It needed Vite in the app at runtime, a second renderer path to keep
equal to the build, and a `dev.js` per project. Once the build became one self-contained file, reloading the build was
simpler and renders exactly what ships.

**What this rules out:**

- Replacing the injected `LocalEmailService`. A project with a real provider must never send real mail from dev; only
  the render step changes. (Using a real provider in place of the passed-in transport is the project's choice.)
- A static `node:fs` or dynamic file import in the service: it would enter a worker bundle.
- Restarting the app after an email edit. Its absence is the point.
