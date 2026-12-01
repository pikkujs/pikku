---
type: decision
title: Virtual users are offered calls by declared scope, approval-gated ones included
description: The catalogue filters by the declared scopes of each RPC rather than by permission functions, and offers approval-required entries like any other, because the virtual user is the human who would approve them
tags: core, virtual-users, scopes, approval
---

# Virtual users are offered calls by declared scope, approval-gated ones included

`packages/core/src/wirings/virtual-user/virtual-user.types.ts` defines the
catalogue entry a virtual user is offered.

The `scopes` field lists the scopes the session must hold to call the RPC, all of
them. Scopes and not permission functions: a scope is declared and checkable,
while a permission is arbitrary code whose verdict nobody can predict without
running it. `reachableCatalogue` in `virtual-user-catalogue.ts` drops any entry
the session's scopes do not cover.

`approvalRequired` does not narrow the catalogue. That gate is for an AI agent
acting on someone's behalf: the agent pauses and a person approves the tool
call. A virtual user calls over the wire as a person, and that person is the one
who would approve. Withholding the call does not model a careful user; it models
a user who cannot do their job. In field-service it left the dispatcher unable to
assign work, so every dispatch scenario ended stuck.

## Rejected: denied by default, opt-in per run

This was the rule until 2026-12. `reachableCatalogue` dropped approval-gated
entries unless the run passed `allowApprovalRequired` (`--allow-approval` on
`pikku virtual-user run`), on the grounds that those calls spend money and move
real traffic. The guard that matters there is the stage, not the call: runs are
refused on production stages, and a non-production stage is where a dispatcher
should be able to dispatch. The flag and the option were removed.

**What this rules out:** a permission function deciding what a virtual user can
see, and an approval gate hiding a call from the person it exists to ask.
