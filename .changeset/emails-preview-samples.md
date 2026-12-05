---
'@pikku/skills': patch
---

`pikku-emails`: a `packages/emails` package exports `samples`, made-up data for each email that previews list and render the emails with, and its build keeps the last output while it runs (`emptyOutDir: false`), so the backend's types do not disappear during a rebuild.
