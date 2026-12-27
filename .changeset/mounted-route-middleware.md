---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Middleware an app registers with `addHTTPMiddleware`, `addTagMiddleware` or `addChannelMiddleware` now runs for the routes and channel actions it mounts from an addon with `refHTTP` and `refChannel`, with the app's own services. It was silently skipped before, so a gate on `'*'` did not cover those routes. Regenerate with `pikku all` for it to take effect on HTTP routes.
