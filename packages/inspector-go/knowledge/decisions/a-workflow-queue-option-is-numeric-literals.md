---
type: decision
title: A workflow queue option is read as numeric literals
tags: workflow, queue
---

# A workflow queue option is read as numeric literals

`pikkuWorkflowFunc({ queue: { batchSize: 2 } })` is extracted from the object
literal: every numeric-literal property of `queue` is kept in source order, and
anything else (a constant, an expression) is dropped silently, as `expose` and
`auth` are. The result is the graph meta's `queue` and the `config` of the
`wf-orchestrator-<workflow>` queue meta that finalize synthesises. A scenario
has no orchestrator queue, so its `queue` goes nowhere.

The golden `testdata/finalize/openapi-workflows` pins both places.
