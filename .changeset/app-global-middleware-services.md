---
'@pikku/core': patch
'@pikku/better-auth': patch
'@pikku/skills': patch
---

The app's own global middleware gets the app's services when it wraps an addon's function, instead of the addon's scoped ones. Middleware that reads the app's variables or secrets no longer fails with `Access denied` on every addon call, and a session middleware registered with `addGlobalMiddleware` now authenticates there. The addon's function and its own middleware stay scoped.
