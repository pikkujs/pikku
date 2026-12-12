---
type: decision
title: A DSL workflow refuses a step virtualUser, writes a let's step result to state by name, and types a const literal like a let
description: virtualUser is scenario-only, a let holding a step result lives in state by an explicit outputState, declarations are keyed per scope, and a const scalar literal is a string, number or boolean context entry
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

**The compiler says where every step result goes.** An earlier version let the
interpreter guess (a name in `workflow.context` took the result into state); a
graph compiled before that change read `["step","x"]` for the same name, so it
broke on the new interpreter, and context membership ignored declaration order
and scope. Now a step node carries its target: `outputVar` for a step output
(read as `["step", name]`) and `outputState` for a workflow variable (read as
`["state", key]`). The interpreter's `bind` writes `state[outputState]` when the
node has one and `step[outputVar]` otherwise, so an old graph runs exactly as it
did.

- A `const` holding a step result is a step output. A `let` holding one is a
  workflow variable: `let x = await workflow.do(...)` and any later
  `x = await ...` write `outputState`, and `x += 1`, `x++` and `x = x + 1` are
  ordinary state sets. A fresh `let x;` or `let x = 0` in a body that runs again
  (a loop, a branch) emits a `set`, so each pass starts clean, and a value
  declared outside a loop is carried across its passes.
- Every declaration of the body has a key (`declKey`, `workflow_dsl.go` /
  `workflow_dsl.rs`), found again from a use by the checker's symbol
  (`keyOf`). The first declaration of a name keeps it; a later one whose scope
  overlaps an earlier one (an enclosing or enclosed block) is `name#2`, so a
  block-local `const y` and a later top-level `let y = 0` never share a slot.
  Loop items, catch bindings and lambda parameters resolve to `item` reads and
  need no key, so shadowing is not refused.
- Only reassigning a derived value (`let kept = items.filter(...)` then
  `kept = ...`) is PKU641 (`reassigns 'kept', which holds a step result`); that
  node is a step output with no state home.
- `graph-to-dsl` prints an `outputState` node as `let x = await ...` and then
  `x = await ...`, hoists a variable read before its first write above the loop,
  and refuses a `name#2` key (not an identifier), listed as unsupported in
  `verifiers/workflow-roundtrip`.

```decision
chosen: Widen literal types for const; refuse virtualUser on plain steps; a let holding a step result is a state variable the node writes by `outputState`; every declaration has its own key.
rules-out:
  - The interpreter deciding by context membership: an old graph, and a name declared after a block-local one, would read the wrong store
  - A new `var` expression op that falls back from step to state: it needs a new op in three evaluators and a `step ran` test
  - Keeping the top-level virtualUsers entry for a plain step: it declares a user the node never uses
because: A compiled graph never behaves differently from the TypeScript body; what cannot be represented fails the build.
```
