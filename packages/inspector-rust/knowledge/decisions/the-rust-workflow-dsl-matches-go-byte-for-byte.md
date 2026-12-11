---
type: decision
title: The Rust workflow DSL extractor matches Go byte for byte, and the shared fixtures prove it
description: pikkuWorkflowFunc whitelist, expression trees, set/fail/waitFor/try steps and the graph conversion are ported to Rust with Go's own messages, checked by three Go goldens and the shared expression cases
tags: [inspector, inspector-rs, workflow, dsl, parity]
---

# The Rust workflow DSL extractor matches Go byte for byte

```decision
chosen: The Rust inspector ports Go's DSL whitelist validator, expression
  compiler, step extractors and graph conversion line for line, including every
  PKU641 message, and the workflow_edge, workflow_spec and workflow_expr
  goldens plus workflow_expr/cases.json are the proof.
rules-out:
  - Leaving the DSL whitelist Go-only (the verifier cases no longer carry an
    engines marker; both engines must pass them)
  - A second copy of the expected expression trees for Rust
because: The CLI defaults to the Rust engine, and a refusal or a graph that
  differs between engines would make a workflow build on one and fail on the
  other.
```

Layout mirrors Go: `visit/workflow_dsl_spec.rs` (whitelist), `workflow_dsl_expr.rs`
(trees, state updates), `workflow_dsl_steps.rs`, `workflow_dsl_fanout.rs` and
`finalize/convert_dsl_to_graph.rs`. The expression compiler is generic over an
env trait so the shared cases run without a checker. A derived error (one the
extractor raises about something the validators already refuse) is dropped when
the spec validator has spoken, as in Go.
