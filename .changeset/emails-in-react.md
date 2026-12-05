---
'@pikku/emails': patch
---

New package. `emailStyles({ theme })` from `@pikku/emails/vite` is a Vite plugin for emails written in React: it turns `className` into inline styles at build time using the project theme, so Tailwind does not ship. A class that cannot be an inline style, or is not known at build time, fails the build.
