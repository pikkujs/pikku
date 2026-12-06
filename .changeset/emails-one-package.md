---
'@pikku/emails': patch
'@pikku/skills': patch
---

`@pikku/emails` is the one package an email needs: its root entry re-exports the `react-email` components and adds `toText(html)`, and it depends on `react-email` (pinned) and `html-to-text`, so a project's `packages/emails` lists neither. `react` and `react-dom` are peer dependencies the project lists. `vite`, `oxc-parser` and `magic-string` are optional peers, loaded only when `@pikku/emails/vite` or `@pikku/emails/dev` is used. The `pikku examples` emails import from `@pikku/emails`.
