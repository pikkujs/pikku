---
type: decision
title: A credential's read path follows its declared type, never a missing value
description: The credential wire service reads a wire credential only from the user's store and a singleton only from the deployment, so an absent user value never falls back to the deployment's token
tags: core, credentials, wire, singleton
---

# A credential's read path follows its declared type, never a missing value

`packages/core/src/services/credential-wire-service.ts` decides where each
credential is read from. The doc comment says the choice is "decided by what the
credential IS — its declared type, as the wiring may have overridden it — and
never by whether a per-user lookup came back empty", because an absence-driven
fallback "would let a user who has not connected read the deployment's own token"
(`credential-wire-service.ts:6-10`).

The resolution type is `{ mode: 'wire' } | { mode: 'singleton' }`
(`credential-wire-service.ts:12`).

In `doLoad`, the user lookup skips every name marked `singleton`.
`loadDeploymentCredentials` reads only `singleton` names. It skips a name
already set explicitly on the wire (`credential-wire-service.ts:97-115`
and `credential-wire-service.ts:134-150`).

An incomplete read cannot establish that a credential is absent. The wire
stages both sets of results until all providers succeed. Explicit assignments
made during a read win at publication. If the read fails, all waiting callers
receive the error. A later call can load a fresh snapshot. The regression
tests live in `packages/core/test/services/credential-wire-load.test.ts`.

**What this rules out:** a `wire` credential falling back to the deployment's
value when the user has none, and a user's stored value being imported under a
name the deployment declared as `singleton`.
