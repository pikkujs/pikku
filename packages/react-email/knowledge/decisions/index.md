---
type: overview
title: Decisions
description: Rules chosen in @pikku/react-email, and what each one rules out
---

# Decisions

A rule that was chosen, and what it rules out.

<!-- pikku:knowledge-index -->

- [Email styles are rewritten by a Vite plugin, not by the inspector](email-styles-are-a-vite-plugin-not-inspector-work.md) — className becomes an inline style when the emails package is built, so Tailwind never ships and the inspector is not involved
- [A class that cannot be known at build time fails the build](a-class-that-cannot-be-known-at-build-time-fails-the-build.md) — only literal class strings and choices between them are accepted, so cn() is refused, and a component that ignores style cannot be detected
- [A runtime's email service is the transport](a-runtimes-email-service-is-the-transport.md) — the project's template service wraps the emailService it is handed, because only the project can render its templates and pikku dev's must go on sending nothing
- [pikku dev renders emails from source, through the project's own Vite config](pikku-dev-renders-emails-from-source.md) — the dev loader in @pikku/react-email/dev loads the emails entry with Vite's SSR loader on every send, so an edit shows without a restart, while production keeps the built package

- [One package, @pikku/react-email, owns react-email and everything an email needs](one-package-owns-react-email.md) — react-email and html-to-text are its dependencies, react and react-dom its peers, and vite, oxc-parser and magic-string optional peers loaded only by /vite and /dev

<!-- /pikku:knowledge-index -->
