---
'@pikku/emails': patch
'@pikku/skills': patch
---

`@pikku/emails` is the one package an email needs, and a project lists it as a dev dependency. Its root entry re-exports the `react-email` content components by name and adds `toText(html)`; it depends on `react-email`, `@react-email/render` (both pinned) and `html-to-text`, and `react` and `react-dom` are its peers. The project's emails build bundles those into `dist`, so a running backend installs only `react` and `react-dom`, and none of `react-email`'s CLI, `esbuild`, `socket.io` or `tailwindcss`. `vite`, `oxc-parser` and `magic-string` are optional peers loaded only by `@pikku/emails/vite` and `@pikku/emails/dev`, which name a missing one. The dev loader retries a failed generation and a broken Vite config on the next send. The `pikku examples` emails import from `@pikku/emails`.
