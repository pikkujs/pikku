---
type: decision
title: A graph run walks its nodes through the workflow wire
description: graph-walker plans in waves and fires every node instance through rpcStep under the planner's instance key, so a graph and a DSL workflow share one engine for durability, retries, leases and unwinds
tags: workflow
---

# A graph run walks its nodes through the workflow wire

Authors declare a flow with `pikkuFlow` and use `wire.flow` inside a node.
A flow can loop back to an earlier node, so calling this a DAG would promise
acyclic execution. The inspector still emits `source: 'graph'` for this form.
That discriminator selects the walker when a pinned version resumes. Changing
the authoring API does not require rewriting stored graphs or run state.
RPC names inside those graphs are a separate contract. Drain runs using the
old addon namespace before switching the wiring.

Supersedes [[workflow-graph-inline-and-queued-runs-share-one-planner]]. The
planner is still the one place that decides what fires next, and everything that
note rules out still holds; what changed is who executes the plan.

`graph/graph-walker.ts` is the body of a pass (`runWorkflowPass`, the same pass
a DSL workflow runs through). It rebuilds the run's instance state in memory as
memoised steps resolve, asks `planGraphTransitions` what fires, fires that wave,
and plans again. Every instance goes through `rpcStep` (`graphStep` on the
service) with the planner's `instanceKey` as its step name, so a replayed pass
finds its finished nodes done and the engine's claim, lease, retry and unwind
machinery applies unchanged. Nothing reads the store to learn what ran: the
planner sees only the instances the walker has fired or replayed, so a step a
node creates through its own `workflow.do` is not mistaken for a graph node.

```decision
chosen: One planner, one engine. The walker plans in waves and fires each
  instance through rpcStep; graph-runner.ts, its executor, is deleted.
rules-out:
  - Compiling `$ref` inputs into expression trees so a graph runs on the DSL
    interpreter: refs into loops and fanned nodes do not map onto it
  - Keeping graph-runner as a second executor: two retry, claim and unwind
    paths for one kind of step
because: The planner already encodes joins, loop revisits, fanout and recovery.
  The wire already owns durability. Joining them changes which calls happen,
  never how a call behaves.
```

## A step is a graph node when the engine is told so

`rpcStep` takes an internal request that is not part of `WorkflowStepOptions`:
an explicit step name (no ordinal), an explicit `fromStepName` (the planner's
predecessor, since concurrent instances have no single "last step"), and the
graph node it runs. A graph node's RPC gets `wire.flow` (branch, run state,
`recoveringFrom` read by instance key) and a full `wire.workflow`, inline and
queued, and a branch it chose is persisted before the result. A graph node goes
to a worker whenever its run is queued, whatever its function declares; a DSL
step goes by its function's `workflowQueued`. Agents dispatch through the shared
invoker, so `workflow.do('agentName', ...)` works in a DSL workflow too.

## Waves settle before the pass moves on

Each wave is waited for with a settle-all, not `Promise.all`: a rejection must
not leave the rest of the wave running behind a pass that has already ended,
where on a queue it would outlive the run lease. Each outcome is then
classified. A success is recorded with its branch. A failure that is not
control flow (`isControlFlow`, shared with the DSL interpreter) marks the
instance failed. A `WorkflowAsyncException` leaves it in flight. The most
significant error is rethrown: how a run is cancelled, suspended or refused
outranks a step still pending, which outranks a failure. The DSL interpreter's
parallel group and parallel loop use the same helper.

## Recovery, blocked nodes and the output

An unrecovered failure fails the run with `GRAPH_NODE_FAILED` through
`failOrUnwind`. A recovered one writes `recoveringFrom:<instance>` and
`noCompensate:<failed>` to run state before the recover node fires, as the
runner did.

When nothing is in flight, nothing can fire and planned work is still waiting,
the run fails with `GRAPH_NODE_BLOCKED` naming the nodes. It covers a join that
reads a node on a branch not taken, and a fanned node with a recovered
(non-`'ignore'`) item, which can never complete and would otherwise skip its
`next` silently. A node that can never run is a fault in the graph, and a run
left `running` forever hides it.

A completed graph run's output stays `undefined`. `startNode` is written to run
state at start and read on every pass, so a queued run keeps its scope. The
session is checked once, at start.

## Retries

A node that declares no `retries` gets the engine default
(`DEFAULT_STEP_RETRIES`), inline and queued, as every other step does. The
runner ran an inline node once and a queued one with the default, which made the
same graph behave differently by where it ran.

## The runner is gone

`graph/graph-runner.ts` and the switch that chose between it and the walker are
deleted. The owner's rule was to delete as soon as three things held, with no
switch kept for a release: every graph test passes on the walker, a comparison
of the two engines on every graph (project graphs and 27 hand-built ones, inline
and queued, deterministic fake RPCs) differs only where the owner approved, and
a queued run switched from the runner to the walker at every possible job ends
where a walker run does. All three held, so the comparison and the resume matrix
went with the runner; with one engine they compare nothing. The one-time
matrix saw no duplicate dispatch: the in-memory store keeps no step lease, so a
`running` step is re-dispatched on replay, and no fixture left one behind.

The differences the owner approved, and why:

- A node that declares no `retries` gets the engine default of 5 inline too,
  because one graph should not behave differently by where it runs.
- A join that waits on a branch not taken, and a fanned node with a recovered
  item and a `next`, fail the run with `GRAPH_NODE_BLOCKED`. The runner left the
  first running forever and silently skipped the `next` of the second.
- A queued run started at a `startNode` stays scoped to it. The runner dropped
  the scope after the first pass and fired the other entry nodes too.

A graph node's `getState()` no longer returns the engine's own `recoveringFrom:`,
`noCompensate:` and `__graph:` keys.

## A version fallback runs what the version was

A run whose workflow changed since it started resumes by the `source` stored
with the version it started on. A `graph` version runs the walker on
`version.graph`; a `dsl` version runs the DSL interpreter on its compiled graph,
and fails with `VERSION_CONFLICT` when that version was never compiled. A DSL
version used to go to the graph runner, which skips every flow node.
