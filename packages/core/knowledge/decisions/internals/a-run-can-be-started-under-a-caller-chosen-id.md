---
type: decision
title: A run can be started under a caller-chosen id
tags: workflow
---

# A run can be started under a caller-chosen id

Starting a sub-workflow is two writes: create the child run, then record its
id on the parent step. A kill between them leaves a child the parent does not
know about, and replay starts a second one. Giving the child an id the parent
can compute again makes the start safe to repeat.

This change is only the plumbing. `createRun` and `startWorkflow` take an
optional `runId`; every store uses it instead of generating one.
`startWorkflow` returns the existing run, untouched and not re-dispatched, when
that id already exists. Nothing passes a `runId` yet.

The existence check is read-then-create, not atomic. Two concurrent starts of
one id can both pass it; kysely and mongo then refuse the second on the primary
key, redis would overwrite the run's hash. The caller is the parent's run, which
runs under a lease, so concurrent starts of one child are not expected.
