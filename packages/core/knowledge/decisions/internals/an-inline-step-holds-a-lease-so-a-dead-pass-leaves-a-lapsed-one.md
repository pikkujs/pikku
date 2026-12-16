---
type: decision
title: An inline step holds a lease, so a pass that dies leaves one that lapses
description: A running step with no lease and no child run is nobody's, and is taken back as a counted attempt; an inline step leases itself while it works so a live one is told apart
tags: workflow
---

# An inline step holds a lease, so a pass that dies leaves one that lapses

`runInlineRetryLoop` marks a step `running` and used to leave it with no lease.
A pass killed mid-step then left `running` with `lease_expires_at = NULL`, which
`isStepLeaseLive` and the stores' claims read as "held, by someone else". The
resumed run never took it back: `runningStepLease` saw no lease, a queued
dispatch's claim refused a null lease (`lease < now` never matches NULL), the
job was acknowledged, and the step stayed `running` for ever while the sweep
resumed the run on every tick.

- The loop now takes a lease on its attempt (`DEFAULT_STEP_LEASE_MS`) and
  renews it like a queued step's (`startStepLeaseRefresh`) until the work
  settles. A live one is `held`: a resumed pass waits and never runs it twice.
  A lapsed one is `lapsed`: it is taken back as a counted attempt
  (`takeBackLostInlineStep` for an inline target, the claim for a queued one),
  and fails with `WorkflowStepLeaseExpiredError` once `retries` are spent.
- `isRunningStepHeld` is the one rule for "is anything working this step": a
  lease that has not lapsed, or no lease with a `childRunId` (parked on a
  sub-workflow, driven by the child settling). Any other leaseless `running`
  step is an orphan, whether from before inline steps leased or from a store
  that records no lease on an inline mark, and counts as lapsed. The Kysely and
  MongoDB claims match it; the stalled-run finders already did.

**What this rules out:** treating a null lease as live to be safe. It is only
safe where something else is waiting on the step, and for an orphan nothing is.
