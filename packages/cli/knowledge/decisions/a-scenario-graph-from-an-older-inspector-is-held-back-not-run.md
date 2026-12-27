---
type: decision
title: A scenario graph from an older inspector is held back, not run
description: pikku scenario run skips, and fails the run for, a scenario whose compiled graph holds its scenario calls as plain RPC nodes, because the graph interpreter would run each one as an internal workflow.do that the scenario guard refuses
tags: cli, scenarios, workflow, inspector
---

# A scenario graph from an older inspector is held back, not run

A scenario runs from its compiled graph. The current inspectors (Go and Rust)
compile every scenario call (`do`, `given`, `when`, `then`, the expectations) to a
`wireCall` node, and the scenario runtime decides what each one means: a
`given`/`then` with a `pikkuScenarioStep` runs in the CLI process with no virtual
user, and an app call goes out as one.

An inspector from before that change wrote the same calls as plain RPC nodes
(`rpcName`, with `scenarioStepPhase` on steps, and `input` refs rather than
expression trees). Core no longer runs a scenario from its function body, so the
interpreter runs such a node through `wire.do` as an internal step. The
[guard](a-scenario-run-refuses-every-internal-call-that-is-not-made-as-a-virtual-user.md)
then refuses the first step of every scenario, with a message about a missing
virtual user that points at the scenario source instead of at the graph.

`pikku scenario run` checks the graph it is about to run (the runtime meta the
project bootstrap loaded) with `scenarioNodesCompiledAsRpc`. A scenario with such
nodes is skipped with a reason naming the steps and the fix, and the run exits
non-zero.

The usual way to get there: `PIKKU_INSPECTOR=go` in a pikku checkout, where
`@pikku/inspector-go` resolves `prebuilt/<platform>` before `bin/`, so a prebuilt
left by an old `build:go --all` shadows every newer `bun run build`.

**What this rules out:** running a legacy scenario graph by translating its RPC
nodes back into scenario calls. Its inputs are `$ref` maps the interpreter does not
evaluate, so it could not run exactly; regenerating is the fix. It also rules out
weakening the guard: a `workflow.do` without a virtual user stays refused.
