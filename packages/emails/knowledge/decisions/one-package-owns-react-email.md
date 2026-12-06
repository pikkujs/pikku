---
type: decision
title: One package, @pikku/emails, owns react-email and everything an email needs
description: a project's emails package lists @pikku/emails as a dev dependency, which owns react-email, html-to-text, the build plugin and the dev loader; the build bundles the components in, so the only runtime dependencies are react and react-dom
tags: emails, dependencies, react-email, vite
---

# One package, @pikku/emails, owns react-email and everything an email needs

A project's `packages/emails` used to list `react-email` (pinned), `html-to-text`, `react`, `react-dom` and, as a dev
dependency, `@pikku/emails`. The pin lived in every project and drifted from the version the plugin was written against.

`@pikku/emails` now owns it, and the project lists it as a **dev** dependency:

- `dependencies`: `react-email` (exact `6.11.19`), `@react-email/render` (exact `2.3.1`, because react-email asks for
  `>=2.3.1` with no ceiling) and `html-to-text`. The plugin reads the markup `react-email`'s `Tailwind` renders, so the
  pin belongs next to the plugin, not in each project. The root entry re-exports the content components by name
  (`Button`, `Heading`, `Text`, ...) and adds `toText(html)`; `Tailwind`, `render` and the preview tooling are not
  re-exported. `"sideEffects": false` lets a bundler drop what an email does not use.
- **why a dev dependency.** `react-email` 6.11.19 ships its CLI and preview server in the same package, with
  `esbuild`, `socket.io`, `tailwindcss`, `chokidar`, `prettier` and `commander` as regular dependencies, and its entry
  imports `tailwindcss`, `prismjs` and `marked`. A backend that installs it for production installs all of that and loads
  `tailwindcss` at startup. Nothing here uses the preview server (Studio has its own preview), and the standalone
  `@react-email/*` component packages are deprecated, so the components cannot simply be taken from there.
- **the build bundles them.** The project's `vite.config` externalizes only `react`, `react-dom` and `node:`; the
  components, `toText` and what it needs are bundled into `dist/index.js` (about 260 KB unminified), and tree-shaking drops
  `tailwindcss`, `prismjs` and `marked`. A production install holds `react` and `react-dom` for emails and nothing
  else, and the verifier fails if the built file imports more. The inlined packages are MIT, BSD-2-Clause or
  BSD-3-Clause (`react-email`, `html-to-text`, `htmlparser2`, `parseley`, `selderee`, `leac`, `peberminta`,
  `domhandler`, `domelementtype`, `entities`, `deepmerge-ts`, `dom-serializer`).
- `peerDependencies`: `react` and `react-dom`. `react-email` itself peers them, and two copies of React break hooks
  and the JSX runtime, so the project lists them and there is exactly one. `@types/react` is an optional peer.
- optional peers, loaded lazily: `vite`, `oxc-parser` and `magic-string`. Only `/vite` and `/dev` need them, and they
  `import()` them on first use (a missing one is named, with what to do), so the root entry loads none
  (`test/lazy.test.ts` fails if it does). The project lists them as dev dependencies.

The email service types and `LocalEmailService` stay in `@pikku/core`: they are the transport, and this package is
only what renders. Merging the plugin into `@pikku/vite` was tried and dropped: `@pikku/vite` is for the frontend, and
the emails package is not a frontend.

`emailStyles` stays explicit in the emails package's `vite.config` (`emailStyles({ theme })`). Applying it from
`pikku.config.json` is a possible follow-up, not built.

**What this rules out:** a project pinning `react-email` or depending on `html-to-text` itself, `@pikku/emails` as a
runtime dependency of a project, a second React, and making `vite`, `oxc-parser` or `magic-string` regular dependencies.
