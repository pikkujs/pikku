---
type: decision
title: A list function needs a session unless it says auth false
description: A pikkuListFunc is registered as session-required like a pikkuFunc, and only its own auth false makes it sessionless
tags: [inspector, functions, auth]
---

# A list function needs a session unless it says auth false

`pikkuListFunc` is documented and typed as a `pikkuFunc`: `session` is present on its
wire. The inspector used to mark it sessionless, so an exposed list with no `auth`,
`scopes` or `permissions` answered an anonymous caller.

It is now sessionless only when the function itself sets `auth: false`, as workflows are.
The private-column check follows the same rule.

A route's `auth: false` does not open an exported one. The function may also be exposed as an RPC, so a
route must not decide that for it. A public route on a list function that has not opened
itself fails the build with `AUTH_DISABLED_REQUIRES_SESSIONLESS`. One written inline in a
route is not an RPC, so it follows the route's `auth`, as an inline `pikkuFunc` does.

An app's own helper around `pikkuListFunc` is not recognised and stays sessionless, as one
around `pikkuFunc` does. PKU574 reports it when it is exposed.
