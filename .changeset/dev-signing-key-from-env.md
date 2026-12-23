---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku dev` started with `VIRTUAL_USER_SIGNING_KEY` trusts that key, instead of ignoring it for the one in the project's runtime dir. The CLI already signed with the variable when it was set, so exporting it made every virtual user sign-in to a dev server fail. The private key is blanked from the environment before the app reads it. Without the variable nothing changes.
