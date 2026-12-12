---
type: decision
title: A DSL workflow never compiles into a graph that stops early
description: A trailing if, switch or try links every arm to the continuation, and two call sites sharing a step name are PKU641, because either one ends the run silently
tags: [inspector-go, inspector-rust, workflow, dsl, diagnostics]
---

# A DSL workflow never compiles into a graph that stops early

Decided 2026-12-12. `runChain` in the workflow interpreter ends a chain at a
node with no `next`, so a graph that drops a link runs the workflow short and
the build still passes. Two shapes did that.

**Nested constructs.** `linkToNext` patched only the tail of the `next` chain.
When the tail was a branch or switch (an `if` last in an `if` arm), its arms were
never linked to the continuation, and the run ended inside the inner `if`.
`linkChain` (`internal/finalize/convert_dsl_to_graph.go`, mirrored in
`inspector-rust/src/finalize/convert_dsl_to_graph.rs`) now links every arm of a
trailing branch or switch, recursively. Terminal arms (`return`, `fail`,
`cancel`) stay terminal. A loop or parallel body is not linked: it ends once per
item and the loop node's own `next` continues.

**Try is not followed.** The interpreter runs a try's blocks as nested chains and
then takes the try node's `next`. Linking the blocks' tails to the continuation
ran the continuation inside the try (an error there was caught by the catch) and
again after it. A workflow that ends in a `return` hid the second run; one that
ends without it ran its last steps twice. The blocks now end at their own tail.

**Step names.** A step name is its graph node id, so two call sites with one name
became one node. `claimStepName` (`internal/visit/workflow_dsl.go`, mirrored in
`workflow_dsl.rs`) refuses a second call site, keyed by source position, with
`step name 'X' is used by more than one step (line A and line B); step
names must be unique`. The same call site extracted twice, or run once per item
of a loop, is one claim. It covers rpc, inline, sleep, waitFor and scenario
steps; suspend, milestone and approval nodes have synthetic ids.

**Empty arms and break-only cases.** An `if` arm with no statements keeps its
`branches[]` entry with no `entry`; the interpreter then takes the branch node's
`next`, so a true condition no longer falls through to the `else`. A switch case
whose statements extract to nothing carries `breaks: true` when it had a
statement (a `break`): it goes to the continuation. A bare label (no statements)
still falls into the next clause, so stacked labels work.

**Switches the graph cannot hold are PKU641.** A non-empty clause that is not the
last must end in `break`, `return` or `throw` (the graph does not fall through
into the next body), and `default` must be the last clause.

**Reserved names.** Node ids the compiler makes for unnamed steps (`step_<n>`,
`step_<n>_branch<n>_<n>`, `_else`, `_try`, `_catch`, `_case<n>`, `_default`,
`_child`, `_item`, `_after<n>`) share a namespace with step names, so a step named
like one is PKU641. `validateDslNodeIds` at finalize also refuses any workflow
whose converter output holds one id twice, as a backstop.

```decision
chosen: Link every exit of a trailing branch or switch; leave try blocks unlinked; refuse a repeated step name.
rules-out:
  - Renaming the second step (`Name 2`): the run would record different step names than the source says
  - Letting the second call site win: its missing `next` ends the run
  - Linking try blocks to the continuation: it runs the continuation twice
because: The owner rule is that what the compiler cannot convert faithfully fails
  the build; it never compiles into something that runs differently.
```
