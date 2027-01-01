---
type: decision
title: In a workflow an addon runs only its own functions and those the app lends it
description: wire.workflow runs steps as the app, so an addon called from a workflow could run any function of the app with workflow.do
tags: [addons, workflow, rpc]
---

# In a workflow an addon runs only its own functions and those the app lends it

A step runs with the rpc of the run, which is the application's. An addon's
function called from a workflow finds that workflow on its wire, so the limits of
its own `rpc` did not apply to `workflow.do` and `workflow.waitFor`.

`workflowForAddon` (`packages/core/src/wirings/addon/addon-workflow.ts`) resolves
the name first. What `wireAddon({ functionGrants })` names comes first, as the app
names it. Any other name resolves as it does for the addon's `rpc`: its own
functions by their bare name, and those of the addons in its `uses` by the alias.
Anything else throws `AddonStepNotGrantedError` before a step is recorded.

**Why a grant.** `flow:fanout` exists to run a function of the app for every item,
and gets its name as input. That name is not a permission: input can come from a
request.

Everything else on the workflow is unchanged, and so is the body of a workflow of
the addon's own.
