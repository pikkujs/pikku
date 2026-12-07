---
'@pikku/skills': patch
---

`pikku-emails` is split in two. `pikku-emails` keeps what does not depend on the renderer: what an email is in a Pikku app, sending through the email service and a provider, per-language wording and sample data. The new `pikku-react-email` holds the React part: the `packages/emails` package, writing an email with the components of `@pikku/react-email`, styles and the build plugin, the import contract, dev rendering and the samples file.
