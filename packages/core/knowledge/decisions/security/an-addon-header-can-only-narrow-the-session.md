---
type: decision
title: An addon header can only narrow the session, and an unknown addon is refused
description: addon-scope-cap intersects the session's scopes with the named addon's role, so naming an addon never widens access, and a name the host does not know is a 403
tags: core, middleware, scopes, addons
---

# An addon header can only narrow the session, and an unknown addon is refused

`addonScopeCap` in `src/middleware/addon-scope-cap.ts` reads the
`x-pikku-addon` header after the session middleware. A request without a
session or a selector continues unchanged. A selector the host cannot
resolve raises `ForbiddenError`. An installed addon with an empty role has
no scopes.

The addon role limits the request for the lifetime of its local session
view. `withScopeCap` in `src/scopes.ts` takes a snapshot of the role and
intersects it with the viewer's grants. A second restriction intersects
both roles. `setInitialSession` installs that view without asking the
session store or cookie middleware to persist it.

`withLiveScopes` applies the same limit to each new set of grants. This
lets the viewer gain and lose access within the role while a local
subscription stays open. Keeping only the original intersection would
exclude later grants. Clearing `scopesResolvedAt` would hide revocations.

A weak map associates the role with the local view and each refreshed
successor. The original session remains available to other requests.
The limit is absent from serialized sessions. A receiving process must
establish its own restriction when it constructs a new view.

`test/middleware/addon-scope-cap.test.ts` covers repeated refreshes, new
grants, revocation, independent requests and intersecting roles.
