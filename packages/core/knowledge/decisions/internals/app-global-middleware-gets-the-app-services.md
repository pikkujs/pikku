---
type: decision
title: The app's global middleware gets the app's services, around an addon's function too
description: Running the application's globals on the addon's scoped services denied them the variables and secrets the application owns; the scope applies to the addon's code, not to the host's
tags: [middleware, addons, packages, security]
---

# The app's global middleware gets the app's services

Around an addon's function, middleware the application registered with
`addGlobalMiddleware` runs with the application's singleton services. The
addon's own middleware, and the function itself, run with the addon's scoped
ones.

All of them used to get the addon's. A deploy platform's telemetry middleware
reading its own variable then threw `Access denied to variable`, and every call
into an addon failed.

The scope exists to limit what the addon's code can read. The application's
middleware is the application's code, so nothing is gained by limiting it.

A call made from inside an addon carries that addon's services, so the
application's are read from its package state rather than from the caller.

The application's HTTP groups get the application's services too; see
`an-http-pattern-is-always-the-apps.md`. Tag and wiring middleware are
unchanged: they get the services of the function they wrap.

**What this rules out:** granting a variable or secret to an addon so that the
application's middleware can read it. That lends the value to the addon's code,
and a platform's variables can include a signing secret.
