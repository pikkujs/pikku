---
type: decision
title: A DSL workflow refuses a step virtualUser, keeps a defaulted step-bound name in state, and types a const literal like a let
description: virtualUser is scenario-only, a name with a default stays workflow state when a step is assigned to it, and a const scalar literal is a string, number or boolean context entry
tags: [inspector-go, inspector-rust, workflow, dsl, diagnostics]
---

# A DSL workflow refuses what its graph would misread

Decided 2026-12-12. Three shapes compiled and then behaved differently from the
body.

**A const literal is typed like a let.** `const role = 'member'` filed its
context entry under `inferSimpleType`'s fallback, `object`, because the checker
type of a const is the literal type (`"member"`, `5`, `true`). `inferSimpleType`
(`internal/visit/workflow_dsl.go`, mirrored in `workflow_dsl.rs`) now widens a
string, number or boolean literal type to `string`, `number` or `boolean`. A
union of literals still falls to `object`, as it does for a `let`.

**virtualUser is scenario-only.** `workflow.do(..., { virtualUser })` in a plain
`pikkuWorkflowFunc` was recorded in the workflow's top-level `virtualUsers` list
but never on the node, so the run ignored it. `virtualUserOption`
(`workflow_dsl_scenario.go`) now refuses any `virtualUser` property outside a
scenario with PKU641. The generic invocation scan in `group_workflow.go` still
lists the name; the build fails first.

**A defaulted name that holds a step result is a workflow variable.** `let x = 0;
if (c) { x = await workflow.do(...) }` read `["step","x"]` after the branch, which
is undefined when the branch was skipped, and `x = x + 1` after the step emitted a
`set` into `state.x` that no read saw. A name with a context default is now never
marked a step output (`markOutput`, `workflow_dsl.go` / `workflow_dsl.rs`), so
every read is `["state","x"]` and `x = x + 1` is an ordinary state update. The
interpreter (`bind` in `workflow-interpreter.ts`) writes a step result into
`state` when its `outputVar` is a `workflow.context` name and into `step`
otherwise, so the latest write in program order wins in branches, loops and
replays (a replay starts with fresh state and re-runs the memoised steps in
order). `packages/cli`'s `allWorkflow` (`meshRPC`, `webhook`, `remoteJobs`, ...)
uses this shape and now compiles to state reads.

A name with no default (`let x = await workflow.do(...)`, or a `const`) is
step-bound for good; `x = x + 1` on it is PKU641 (`reassigns 'x', which holds a
step result`), because a later read would still see the step result. Declare it
with a default first, or bind the new value to a new name.

**Shadowing a defaulted name is PKU641.** A graph has one flat state, so a
block-scoped `const y`, a loop item, a catch binding or a lambda parameter named
like a workflow variable declared with a default at the top of the body would
write or read the outer variable. `specChecker.declare` (`workflow_dsl_spec.go`,
mirrored in `workflow_dsl_spec.rs`) refuses it: `'y' shadows the workflow
variable 'y' declared at line N; use a different name`.

```decision
chosen: Widen literal types for const; refuse virtualUser on plain steps; keep a defaulted step-bound name in state; refuse reassigning a step result with no default.
rules-out:
  - Reading `["step",x]` for a defaulted name: a branch that skips the step would read undefined, not the default
  - A new `var` expression op that falls back from step to state: it needs a new op in three evaluators and a `step ran` test
  - Keeping the top-level virtualUsers entry for a plain step: it declares a user the node never uses
because: A compiled graph never behaves differently from the TypeScript body; what cannot be represented fails the build.
```

The graph-to-dsl generator (PR #2721) was not on main when this landed. It will
need to stop writing `const` for context variables as a workaround, and must not
emit `virtualUser` on plain steps or reassign a step-bound name.
