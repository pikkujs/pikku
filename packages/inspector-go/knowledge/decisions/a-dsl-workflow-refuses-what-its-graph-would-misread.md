---
type: decision
title: A DSL workflow refuses a step virtualUser and a step-result reassignment, and types a const literal like a let
description: virtualUser is scenario-only, a step-bound name cannot be reassigned, and a const scalar literal is a string, number or boolean context entry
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

**A step result cannot be reassigned.** `let x = 0; x = await workflow.do(...);
x = x + 1` emitted a `set` into `state.x`, while every read of a step-bound name
is `["step","x"]`, so later reads saw the un-incremented result. Reads resolve a
name once at compile time (`dslExprEnv.nameKind`), and a name that is both a
context variable and a step output has no single home. `extractExpressionStatement`
refuses the write with PKU641 (`reassigns 'x', which holds a step result`); bind
the new value to a new name.

```decision
chosen: Widen literal types for const; refuse virtualUser on plain steps; refuse reassigning a step-bound name.
rules-out:
  - Routing the set into the step map: a branch that skips the step would then read an undefined step, not the context default
  - Keeping the top-level virtualUsers entry for a plain step: it declares a user the node never uses
because: A compiled graph never behaves differently from the TypeScript body; what cannot be represented fails the build.
```

The graph-to-dsl generator (PR #2721) was not on main when this landed. It will
need to stop writing `const` for context variables as a workaround, and must not
emit `virtualUser` on plain steps or reassign a step-bound name.
