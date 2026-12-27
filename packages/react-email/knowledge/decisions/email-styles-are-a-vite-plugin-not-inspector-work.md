---
type: decision
title: Email styles are rewritten by a Vite plugin, not by the inspector
description: className becomes an inline style when the emails package is built, so Tailwind never ships and the inspector is not involved
tags: emails, vite, tailwind, inspector
---

# Email styles are rewritten by a Vite plugin, not by the inspector

`emailStyles` in `packages/emails/src/vite.ts` rewrites `className` to an inline `style` while the project's emails
package is built.

It is a build plugin and not inspector work because it rewrites source. The inspector reads a project and describes it
to the code generators; it does not change what the project's own modules compile to. Rewriting styles belongs in the
step that already compiles the `.tsx`.

It also keeps the toolchain out of the server. Tailwind runs inside the plugin, through `react-email`, and the built
modules hold plain style objects. A server that sends mail needs React and `react-dom/server`, not Tailwind and not
`@react-email/render`.

Functions stay plain `.ts` and import the emails package's built output and declarations. Exporting `.tsx` source
would pull JSX into the backend's typecheck.

`react-email` is pinned to an exact version in `dependencies` of `@pikku/react-email` (see [one package owns react-email](one-package-owns-react-email.md)): the plugin reads the markup its `Tailwind`
component renders, so a different version is a change to the plugin's input.

**What this rules out:** moving the rewrite into `pikku all`, rendering `<Tailwind>` when an email is sent, and an
emails package that publishes its `.tsx` source.
