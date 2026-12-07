---
'@pikku/react-email': patch
'@pikku/skills': patch
---

`@pikku/react-email` is the one package an email needs, and a project lists it as a dev dependency. Its root entry re-exports the `react-email` content components by name and adds `toText(html)`; it depends on `react-email`, `@react-email/render` (both pinned) and `html-to-text`, and `react` and `react-dom` are its peers. The project's emails build bundles those into `dist`, so a running backend installs only `react` and `react-dom`, and none of `react-email`'s CLI, `esbuild`, `socket.io` or `tailwindcss`. `oxc-parser` and `magic-string` are optional peers loaded only by `@pikku/react-email/vite`, which names a missing one. Under `pikku dev` the app renders the built `dist/index.js` and imports it again when the watch build changed it, so an edit shows on the next send and dev is exactly what ships; there is no dev loader. The `pikku examples` emails import from `@pikku/react-email`. The components are the package's own API: `emailStyles` fails the build, with file and line, on a project file that imports `react-email` or `@react-email/*`.
