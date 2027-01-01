---
type: decision
title: In a workflow an addon runs only its own functions and those the app lends it
description: wire.workflow runs steps as the app, so an addon called from a workflow could run any function of the app with workflow.do
tags: [addons, workflow, rpc, security]
---

# In a workflow an addon runs only its own functions and those the app lends it

A step runs with the rpc of the run, which is the application's. An addon's
function called from a workflow finds that workflow on its wire, and
`workflow.do` and `workflow.waitFor` ran whatever name it gave them. The limits
on `wire.rpc` did not apply.

`workflowForAddon` (`packages/core/src/wirings/addon/addon-workflow.ts`) gives
an addon's function a limited one. What `wireAddon({ functionGrants })` names
comes first, as the app names it. Any other name resolves as it does for its
`rpc`: its own functions by their bare name, and those of the addons in its
`uses` by the alias. Anything else throws `AddonStepNotGrantedError` before a
step is recorded.

**Why a grant and not a plain refusal.** `flow:fanout` exists to run a function
of the app for every item, and gets its name as input. The name in the input is
not a permission: input can come from a request.

The addon still reads the name, the run and what it compensates for, and can
sleep, suspend, ask for approval and leave a milestone. Methods a run extension
adds, such as those of a scenario, run what they are told to and are left out.

An addon's functions in a workflow of its own are limited in the same way. The
body of that workflow is not: the engine puts the namespace before a bare name,
in a DSL workflow and in a graph. The app's own middleware and wire services
factory keep the whole workflow. An addon's scenario steps do too: they are
tests and need the scenario's own methods. An addon's own middleware gets the
limited workflow, so changing it in place does not reach the body.

The limit is not taken off the wire when the call ends, because the addon can
have kept the wire. The name is resolved before the step, so `mapStepCall` does
not put it through `uses` again when the addon started the run. Only the engine
can mark a wire as a step's.

**Known limits.** A grant does not work in a run the addon started itself
without a queue: its steps run as the addon. The body of an addon's workflow can
name any addon of the app, not only those in its `uses`.

**What this rules out:** giving an addon a new workflow method that takes a
function name without resolving it here.
