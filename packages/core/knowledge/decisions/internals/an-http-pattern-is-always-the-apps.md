---
type: decision
title: An HTTP middleware pattern is always the app's
description: addHTTPMiddleware patterns resolve from the application alone, so they also cover a route mounted from an addon with refHTTP; they used to be looked up in the addon and were silently skipped
tags: [middleware, addons, packages, security]
---

# An HTTP middleware pattern is always the app's

Only an application wires HTTP routes, so the pattern a route's metadata names
is always one the application registered. `combineMiddleware` reads it from the
application's state, whatever package the function comes from.

It used to read the function's package. A route mounted with `refHTTP` carries
the addon's package, so a gate the app put on `'*'` was silently skipped. The
inspector also recorded no pattern for such a route.

**Still not covered:** the application's tag middleware on a mounted route, and
its channel middleware on an action mounted with `refChannel`. Neither runs. A
tag on a mounted route may be the addon's own, so matching it by name against
the application's groups would run a group that has nothing to do with it.

**What this rules out:** an HTTP pattern of an addon's own. Nothing runs one
registered under a package name.
