---
type: decision
title: The studio session holds the scope roots of wired addons and of collections, never the wildcard
description: Under pikku dev the studio session holds admin, pikku:otlp:runs and the root of each scope the functions of a wired addon require (never `messaging`), read from runtime state when the session is set
tags: cli, studio, auth, addons, scopes
---

# The studio session holds the scope roots of wired addons and of collections, never the wildcard

**Why.** An addon's screens in Studio call the project as the studio session.
That session is not an app user, so no role grant reaches it, and without the
addon's scopes every call to a scoped addon function is a 403.

`studioSession` in
`packages/cli/src/functions/wirings/studio/register-studio-session.ts` adds the
root segment of each scope in the function metadata of every addon wired with
`wireAddon`. It is read when the session is set, so an addon wired or removed
while the dev server runs counts at once. A cloud workspace runs `pikku dev`, so
whoever reaches the workspace holds these roots there.

A root covers the whole tree under it. Where an addon requires a scope under a
root the app also uses, the session holds the app's scopes under that root too. `messaging` is
the exception: an addon never adds that root, because it would also let Studio send.

**collection.** The session also holds `collections` when a function of the app requires a
scope under `collections`. Only the functions `pikku all` generates from `db/collections.ts` do:
the CLI refuses any other `collections` root. Studio's collection screens need it, and `admin`
does not include it.

**messaging.** The session also holds `messaging:read`, `messaging:configure` and
`messaging:retry`, each only when the app has the function `scaffold.messaging` generates for it:
`listMessageDeliveries`, `configureMessaging` and `retryMessageDelivery`, recognized by name.
Studio's messaging screen needs them: who gets which message, what did
not arrive, and trying that again. It does not hold `messaging:send` or `messaging:reconcile`, nor
the root. The app's `MessageRouter` still asks its own `authorize` about the principal `studio`, so
an app decides whether Studio gets in.

**What this rules out:** granting `*`; taking anything else from the app's own
functions, taking roots from a `wireRemoteAddon` addon, or from the `scopes` an app adds on
`wireAddon`, so those stay a 403 for the studio session unless a root above
already covers them; and this session anywhere but `pikku dev`.
