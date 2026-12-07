---
'@pikku/cli': patch
'@pikku/react-email': patch
'@pikku/skills': patch
---

`pikku all` builds a project's `packages/emails` with the package's own `build` script, renders every email with its `samples` in every language (a failure names the email and the language) and writes `.pikku/email/pikku-emails-meta.gen.json`: the emails, the keys of their sample data and the subject in each language. `pikku dev` runs the package's `watch` script beside the app, and `@pikku/react-email` ships `pikku-react-email watch` for it, so a project needs no dev or prebuild script of its own. The `pikku examples` emails register a sample.
