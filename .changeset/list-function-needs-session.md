---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/inspector': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

A `pikkuListFunc` needs a session, as its types already said. It was registered as sessionless, so an exposed list with no `auth`, `scopes` or `permissions` answered callers who were not signed in. Set `auth: false` on the function to make a list public.
