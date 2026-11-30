---
type: decision
title: The admin virtual-user actions run core's rules and dispatch to the scaffold's worker
description: admin:runVirtualUser and admin:setVirtualUserSchedule call startVirtualUserRun and writeVirtualUserSchedule with the declarations the bootstrap registered, queue runs on pikku-virtual-user-runs, and leave the scaffold's own functions in place
tags: admin, virtual-users, scopes, deploy
---

# The admin virtual-user actions run core's rules and dispatch to the scaffold's worker

`runVirtualUser` (`src/functions/run-virtual-user.function.ts`) and
`setVirtualUserSchedule` (`src/functions/set-virtual-user-schedule.function.ts`)
are the actions beside the virtual-user reads. A screen calls them as
`admin:runVirtualUser` and `admin:setVirtualUserSchedule`, which a host that only
forwards namespaced calls can reach. It cannot reach the scaffold's bare
`runVirtualUser`.

**Same rules, one copy.** Neither function decides anything itself. The run is
recorded by core's `startVirtualUserRun`. That function refuses an undeclared
or acted-upon virtual user, refuses production, and resolves the disposition and
seed. The schedule is written by `writeVirtualUserSchedule`. These are the bodies
the scaffold's functions run, so the two doors cannot disagree. The schemas in
`src/lib/virtual-user.schemas.ts` use the scaffold's bounds.

**Declarations come from runtime state, not `metaService`.** Both read
`pikkuState(null, 'virtualUsers', 'meta')` through `src/lib/declared-virtual-users.ts`.
The bootstrap's `workflow/pikku-virtual-users-meta.gen.ts` registers it (see core's
[declared virtual users ship in the bundle](../../../../core/knowledge/decisions/internals/declared-virtual-users-ship-in-the-bundle.md)).
`metaService` reads a meta directory, and a deployed unit has none, so a stage
would see no virtual users. The meta also carries each environment's
`production` flag. Without it the refusal could fall back only to `NODE_ENV`,
which lets a configured production environment through.

**The run goes to the scaffold's worker.** With a `queueService`, the job is
added to `pikku-virtual-user-runs` at one attempt. That is the queue whose worker
`scaffold.virtualUser` wires. When the scaffold is off, the call is refused
before anything is recorded, because the run would otherwise sit at `running`
forever. Whether it is on comes from `runWorker` in the registered meta, which the
CLI writes from `scaffold.virtualUser`. It does not come from the queue registry:
per-unit deploy codegen gives each unit only its own workers, so the admin unit
would never see the worker that lives in another unit. With no queue service, the app is one process, so the run starts
in-process through core's `executeVirtualUserRun`, as the scaffold does. The
addon does not wire a worker of its own. Two workers on one queue name would
compete for the same jobs, and the scaffold's tick, which reaps stranded runs,
belongs with its worker.

**The scaffold's functions stay.** This follows the move of the reads
(3099125): the reads were added to admin and the scaffold kept its own
`getVirtualUserRun`, `listVirtualUserRuns` and `listVirtualUserSchedules`. The
scaffold's `runVirtualUser` is also the entry point its tick dispatches through
under the platform session's `virtualUser:run`. Deprecating it would leave the
tick nothing to call, and delegating to it from an addon is not possible: an
addon's `rpc` resolves names inside its own package.

**Scopes.** `admin:virtualUsers:run` starts a run and `admin:virtualUsers:schedule`
writes a cadence. Both are separate from `admin:virtualUsers:read`, for the
reason the scaffold gives: a run acts as a real user once, and a schedule spends
money on every tick with nobody watching. Both are in `src/scopes.ts` and in
`ADMIN_SCOPE_TREE` in `@pikku/better-auth`. The two must stay identical.

**What this rules out:** a second copy of the run or schedule rules in the
addon, reading declarations through `metaService`, queueing a run that no worker
consumes, and removing the scaffold's functions while its tick depends on them.
