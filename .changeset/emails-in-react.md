---
'@pikku/react-email': patch
---

`@pikku/react-email` is a new package. `emailStyles({ theme })` from `@pikku/react-email/vite` is a Vite plugin for emails written in React: it turns `className` into inline styles at build time using the project theme, so an email carries no Tailwind and no stylesheet when it is sent. A class that cannot be an inline style, or is not known at build time, fails the build.
