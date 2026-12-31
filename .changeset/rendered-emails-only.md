---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/react-email': patch
'@pikku/code-edit': patch
'@pikku/skills': patch
---

**Breaking:** an email is rendered before it is sent. `messaging.email.send` takes a text or an HTML email; spread what your renderer returns into it: `send({ to, ...renderEmail({ name, data }) })`. Removed: `template` sends, `TemplateEmailService`, `TypedEmailService` and their types, the emails build of `pikku all` and its `.pikku/email` file, the emails watch and re-render of `pikku dev`, and `@pikku/react-email/dev`. The sign-in recipes of `@pikku/code-edit` and the CLI's email examples send plain text and need no emails package. A project that keeps a `packages/emails` builds it with its own script before `pikku all` and `pikku dev`. See "Emails are rendered before they are sent" in `docs/MIGRATION.md`.
