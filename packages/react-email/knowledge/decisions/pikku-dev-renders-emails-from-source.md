---
type: decision
title: pikku dev renders emails from source, through the project's own Vite config
description: the dev loader in @pikku/react-email/dev loads the emails entry with Vite's SSR loader on every send, so an edit shows without a restart, while production keeps the built package
tags: emails, dev, vite, hot-reload
---

# pikku dev renders emails from source, through the project's own Vite config

A project imports its built emails package (`dist`, many files from a Vite lib build). Node keeps what it loaded, so an
edit showed in a dev send only after the app restarted, even with `dist` rebuilt.

`createEmailSource` in `@pikku/react-email/dev` loads the project's emails entry (`src/index.ts`) with `ssrLoadModule` from a
Vite server in middleware mode, using the project's own `vite.config`, so `emailStyles` runs exactly as in the build.
Every `load()` first invalidates the module graph, so a component, a message file or the theme is read from disk on
the next send. The Vite server has no file watcher and no HMR socket: nothing is rebuilt until a send asks.

Output generated from files Vite does not read as source (paraglide's compiled messages) is handled by `generated`: its
`run` is called before a load when anything under `watch` has a newer mtime than the last run.

**Where it lives.** A second entry of `@pikku/react-email`, because every project that has the plugin gets the loader
without copying it. The project adds a two-line `dev.js` to its emails package (root, entry, the message compile) and
its template email service takes a `render` function. The service picks the source renderer only when the
`emailService` the runtime passed in is a `LocalEmailService`: the runtime that only logs, `pikku dev`. A deployed
stage injects its own, so it renders `dist`, and the dev entry is imported through a variable so no bundler follows it
into a deploy.

**What this rules out:**

- Replacing the injected `LocalEmailService`. A project with a real provider must never send real mail from dev; only
  the render step changes.
- Watching and rebuilding `dist`. Node would still hold the old modules.
- Vite at send time in production. The built package is what ships.
- Restarting the app after an email turn (a Studio concern: nothing needs to restart any more).

Dev and production must give the same HTML for the same data; `test/dev.test.ts` renders one fixture both ways and fails
if they drift. Each send re-transforms every email module, which is fine for a dev send and not for production.
