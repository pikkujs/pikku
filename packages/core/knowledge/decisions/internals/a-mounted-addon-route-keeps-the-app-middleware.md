---
type: decision
title: A mounted addon route keeps the app's middleware
description: A route mounted with refHTTP carries the addon's package name and was recorded without middleware, so addHTTPMiddleware('*') and tag middleware the app registered never ran for it
tags: [middleware, addons, packages, security]
---

# A mounted addon route keeps the app's middleware

An app that mounts an addon's contract with `refHTTP` or `refChannel` owns the
wiring. Its `addHTTPMiddleware` patterns, its tag middleware and its channel
middleware apply as they do to a route the app wrote itself.

They did not. The inspector recorded no middleware for a mounted route, and the
runtime looked HTTP and tag groups up in the addon's namespace only. A gate the
app put on `'*'` was silently skipped, while the same function reached through a
`ref()` route went through it.

A wiring's groups now resolve from `[null, packageName]`, the application first,
as globals do. The application's groups get the application's services; see
`app-global-middleware-gets-the-app-services.md`.

A function's own tags still resolve from its package alone: they are the addon's
statement about its code, not the app's about a wiring.

**What this rules out:** an addon publishing a route the app's middleware does
not see. A route that has to skip a gate is excluded by the app, in the gate.
