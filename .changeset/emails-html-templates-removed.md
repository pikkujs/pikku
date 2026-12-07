---
'@pikku/cli': patch
'@pikku/code-edit': patch
'@pikku/core': patch
'@pikku/skills': patch
---

Breaking: the HTML email templates are gone. Emails are React components in a `packages/emails` package built with `@pikku/react-email`, and the project's email service renders them when it sends.

Removed: `pikku emails generate`, `init`, `catalog` and `add`, `pikku meta emails`, the `layout-emails-in-package` finding, `renderEmail` and its types, `MetaService.getEmailMeta` and `getEmailTemplateAssets`, `emailsMeta` and the email count in `WiringService.readAllMeta`, `@pikku/code-edit/emails`, `CodeEditService.updateEmailTemplate` and the re-branding of `emails/theme.json` when a theme is applied. A `pikku.config.json` that sets `emailTemplatesDir` is refused with what to do instead. The `placeholder-brand-email` check now reads `packages/emails/src/brand.ts`.
