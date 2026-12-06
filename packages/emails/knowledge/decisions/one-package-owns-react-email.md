---
type: decision
title: One package, @pikku/emails, owns react-email and everything an email needs
description: a project's emails package depends on @pikku/emails alone for react-email, html-to-text, the build plugin and the dev loader, with react and react-dom as peers and the build tools as optional peers loaded lazily
tags: emails, dependencies, react-email, vite
---

# One package, @pikku/emails, owns react-email and everything an email needs

A project's `packages/emails` used to list `react-email` (pinned), `html-to-text`, `react`, `react-dom` and, as a dev
dependency, `@pikku/emails`. The pin lived in every project and drifted from the version the plugin was written against.

`@pikku/emails` now owns it:

- `dependencies`: `react-email` (exact `6.11.19`) and `html-to-text`. The plugin reads the markup `react-email`'s
  `Tailwind` renders, so the pin belongs next to the plugin, not in each project. The root entry re-exports everything
  `react-email` exports and adds `toText(html)`, so a project imports `Button` and the text helper from
  `@pikku/emails` and lists neither package.
- `peerDependencies`: `react` and `react-dom`. `react-email` itself peers them, and two copies of React break hooks
  and the JSX runtime, so the project lists them and there is exactly one. `@types/react` is an optional peer: the
  project's own `tsc` resolves it from the project.
- optional peers, loaded lazily: `vite`, `oxc-parser` and `magic-string`. Only `/vite` and `/dev` need them, and they
  `import()` them on first use, so a production install holds none of them and the root entry loads none
  (`test/lazy.test.ts` fails if it does). The project lists them as dev dependencies.

The email service types and `LocalEmailService` stay in `@pikku/core`: they are the transport, and this package is
only what renders. Merging the plugin into `@pikku/vite` was tried and dropped: `@pikku/vite` is for the frontend, and
the emails package is not a frontend.

`emailStyles` stays explicit in the emails package's `vite.config` (`emailStyles({ theme })`). Applying it from
`pikku.config.json` is a possible follow-up, not built.

**What this rules out:** a project pinning `react-email` or depending on `html-to-text` itself, a second React, and
making `vite`, `oxc-parser` or `magic-string` regular dependencies.
