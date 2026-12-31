---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Middleware an app registers with `addHTTPMiddleware` now runs on the routes it mounts from an addon with `refHTTP`, with the app's own services. It was silently skipped before, so a gate on `'*'` did not cover those routes. Run `pikku all` again for it to take effect.
