---
type: decision
title: One package, @pikku/react-email, owns react-email and everything an email needs
description: a project's emails package lists @pikku/react-email as a dev dependency, which owns react-email, html-to-text, and the build plugin; the build bundles the components in, so the only runtime dependencies are react and react-dom
tags: emails, dependencies, react-email, vite
---

# One package, @pikku/react-email, owns react-email and everything an email needs

**The contract.** The components and their prop types are `@pikku/react-email`'s own API. A project's email files import
them from `@pikku/react-email` and from nowhere else; `react-email` is an implementation detail. Swapping or
reimplementing it later (another library, our own components, another renderer) must not change project code.
`emailStyles` enforces it: a project file that imports `react-email` or `@react-email/*`, as a value, a type, a
re-export or a dynamic import, fails the build with its file and line and the instruction to import from
`@pikku/react-email`. The name leaves room to go beyond React later.

Exported: `Body`, `Button`, `CodeInline`, `Column`, `Container`, `Font`, `Head`, `Heading`, `Hr`, `Html`, `Img`, `Link`,
`Preview`, `Row`, `Section`, `Text`, their `*Props` types, and `toText`. Deliberately not exported: `Tailwind` and
`render` (build-time: the plugin uses them, an email never should, and they pull in `tailwindcss`); `CodeBlock` (needs
`prismjs`) and `Markdown` (needs `marked`), which no email here uses and which would make every bundle consider them.
`Markdown` is a candidate to export under the CMS emails work, when an email's body comes from content.

A project's `packages/emails` used to list `react-email` (pinned), `html-to-text`, `react`, `react-dom` and, as a dev
dependency, `@pikku/react-email`. The pin lived in every project and drifted from the version the plugin was written against.

`@pikku/react-email` now owns it, and the project lists it as a **dev** dependency:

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
- optional peers, loaded lazily: `oxc-parser` and `magic-string`. Only `/vite` needs them, and it
  `import()`s them on first use (a missing one is named, with what to do), so the root entry loads none
  (`test/lazy.test.ts` fails if it does). The project lists them as dev dependencies.

The email service types and `LocalEmailService` stay in `@pikku/core`: they are the transport, and this package is
only what renders. Merging the plugin into `@pikku/vite` was tried and dropped: `@pikku/vite` is for the frontend, and
the emails package is not a frontend.

`emailStyles` stays explicit in the emails package's `vite.config` (`emailStyles({ theme })`). Applying it from
`pikku.config.json` is a possible follow-up, not built.

**What this rules out:** a project pinning `react-email` or depending on `html-to-text` itself, `@pikku/react-email` as a
runtime dependency of a project, a second React, and making `oxc-parser` or `magic-string` regular dependencies.

**Build only, and the helpers that follow from it.** Nothing from this package runs where the emails run: the project lists it as a
dev dependency, and the build bundles the components in. What every project used to copy lives here or in core instead: the
Vite config (`emailsViteConfig({ theme })` from `/vite`, which a project can add to), the build, message compile and watch
(`pikku-react-email build | compile | watch`). The project owns its brand, its wording, its emails and its samples.

**Kept as a tool, not as a contract (2026-12-27, DEV-950).** Pikku no longer has templates: `messaging.email` takes a
rendered email, and neither core nor the CLI builds, watches, lists or renders a project's emails. This package stays
because standalone projects still write emails in React and Studio's design server previews them with `/vite` and
`/messages`. Retiring it, or moving it into Appi, would leave a project without Appi no way to inline its theme. The dev
reload (`/dev`) went: only `pikku dev` used it, through a hook that no longer exists.

```decision
chosen: Keep @pikku/react-email as an optional build tool with no link to core or the CLI.
rules-out:
  - Moving the React tooling into Appi
  - Discovering or building packages/emails from pikku all or pikku dev
because: Standalone projects must stay usable without Appi, and a rendered email needs nothing from Pikku.
```
