---
type: decision
title: A DSL workflow refuses what its graph would read differently from its body
description: virtualUser is scenario-only; a let holding a step result lives in state by outputState; declarations are keyed per scope; a const literal is typed like a let; the input is reassigned only at the top; a fixed field (function name, step option) must be a literal; a sleep duration is an expression; an inherited member read is refused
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
- Every declaration of the body has its own key (`declKey`,
  `workflow_dsl.go` / `workflow_dsl.rs`), found again from a use by the
  checker's symbol (`keyOf`), whatever its scope: sibling `if`/`else` arms,
  switch arms and loop bodies never share one. The first declaration of a name
  keeps it; another is `name_2`, `name_3`, ..., skipping every identifier the
  source file already uses, so a key is a real identifier that
  `graph-to-dsl` prints as the variable's name and that compiles back to itself.
  The parallel body's arms are the one place a key is shared on purpose (they
  bind one per-item result). The legacy `inputs`/`outputs` bindings use the key
  too. Loop items, catch bindings and lambda parameters resolve to `item` reads
  and need no key, so shadowing is not refused.
- Only reassigning a derived value (`let kept = items.filter(...)` then
  `kept = ...`) is PKU641 (`reassigns 'kept', which holds a step result`); that
  node is a step output with no state home.
- `graph-to-dsl` prints an `outputState` node as `let x = await ...` and then
  `x = await ...`, hoists a variable read before its first write above the loop,
  hoists one written in several blocks to a single `let`, and prints a set with
  no expr as `let x` or `x = undefined`. Every graph in the repository round
  trips on both inspectors.
- A catch binds an `Error` (`caughtValue` in the interpreter), so
  `String(e)` reads `Name: message` as the body does.

A run whose stored graph was compiled by a build between #2723 and this change
reads wrong values for a `let` assigned a step result; a graph from before #2723
runs as it always did.

## Four more, found by review (2026-12-12)

An independent review ran each shape through the TypeScript body and its graph
side by side; these four compiled and then ran differently. The checks live in
`internal/visit/workflow_dsl_exact.go` (`workflow_dsl_exact.rs`) and in the
step extractors.

**A reassigned input parameter.** `data = await workflow.do(...)` makes every
later read of `data` a read of that step result: which store a read means is
decided once, in source order. That is exact for a statement directly in the
body, which runs once and in order. Inside an `if`, a loop, a `try` or a
callback the graph would read the step result even when the assignment did not
run, so `validateInputAssignments` refuses it. Binding the reassigned input in
state like a `let` was the alternative, but every read of the parameter, the
legacy `inputs` sources and destructuring would have to move with it; the
refusal points at the exact form, `let current = data` and reassign that.

**A fixed field that held source text.** `extractStringLiteral` reads a template,
a concatenation and any variable's initializer as text, so
`workflow.sleep('z', `${data.a}s`)` stored the duration `"${data.a}s"`, and a
`let rpc = 'a'` reassigned in a branch named the function `'a'`. `exactString`
accepts only a string literal or a `const` of one. A sleep whose duration is not
one compiles to `durationExpr`, which the interpreter already evaluates, so any
duration is exact. The function a step calls (`workflow.do`, a scenario step,
`expectError`, `expectService`, `expectScore`) is refused unless fixed: a node
has no expression for it. Names and reasons already run from `stepNameExpr`,
approval options and waitFor `every`/`timeout` from expressions.

**Step options the graph dropped.** A rpc node's `options` are fixed values, so
`{ retries: data.n }` ran with no retries. In a workflow body each option must be
an inline `key: literal` (or a `const` of one), the object itself inline, and
the key one of `retries`, `retryDelay`, `description`, `compensate`; anything
else is PKU641. A scenario is not checked: its wire call carries the options as
an expression. Two holes on the same path: an approval's shorthand option
(`{ schema, approvers }`) was skipped, and is now read as its name's value, and
a spread there is refused; and the interpreter passed `retries` and
`retryDelay` to `wire.do` but not `compensate: false`, which it now passes.

**A member the value inherits.** The evaluator reads own fields only, so
`r.toUpperCase` or `items.map` read without a call was `undefined` in the graph
and a function in the body. `validateBuiltinMemberReads` refuses an uncalled
read, element read with a literal key, or destructured key when it may reach a
built-in prototype: an `Object.prototype` member always; an array, string,
number or boolean member when the checker resolves the property to a member of
the lib `Object`/`Array`/`ReadonlyArray`/`String`/`Number`/`Boolean` interface,
so a field the type declares (`data.filter` on `{ filter: string }`) stays
readable. Off a value typed `any` only `Object.prototype` members are refused
(see below for why). What the compiler cannot see (a
computed key, an `any` value that is a string at run time) the evaluator now
fails with an error instead of reading `undefined` (`readMember` in
`workflow-expression.ts`).

A second review added the rest of that ground:

- **A step result assigned into a property** (`data.x = await workflow.do(...)`,
  `cur.x = await ...`) left the node with no output binding, so later reads saw
  the old value. It is PKU641: bind the result to a name, then assign the name.
- **A default on the input parameter** (`data: any = { d: 1 }`) was ignored by
  the graph. It is PKU641, with the same message for a destructured parameter.
- **Inherited members off `any`.** Refusing the array and string member names
  off an `any` value was tried twice (only the callable helpers, then the whole
  list) and dropped: it is inconsistent with the first and rejects real code
  with the second, because before a project's types are generated every step
  result is `any` (`preferences.push`, `data.values.map(...)` in the verifiers,
  `Object.keys(data.map)` in the round-trip suite were refused). Off `any` only
  `Object.prototype` members are refused; the evaluator fails any other read
  that reaches an inherited member, so it is loud, not silent. A `const` key
  (`data.s[k]`) is resolved to its value for the typed check.
- **Option keys** are read by `memberKey`: an identifier, string or number key
  is its name, a computed key is PKU641 in step and approval options, and a
  scenario's options tree skips it (the scenario refusal already names it). A
  computed key used to panic the Rust inspector and the Go approval reader.
  `{ 'retries': 2 }`, `{ retries }` (a const), `compensate: (false)`, a
  `satisfies` const as a function name and a parenthesised top-level
  `(data = await ...)` are accepted; a negative `retries` or `retryDelay` is
  refused as a value no step can have.
- A string read by a key that is not a canonical index (`'abc'['01']`) is
  undefined, as in JavaScript.

The e2e `chaosFanoutWorkflow` set `retries: data.shardRetries`, which the graph
had been dropping; it is `retries: 1` now, the one value its callers relied on.

```decision
chosen: Widen literal types for const; refuse virtualUser on plain steps; a let holding a step result is a state variable the node writes by `outputState`; every declaration has its own key.
rules-out:
  - The interpreter deciding by context membership: an old graph, and a name declared after a block-local one, would read the wrong store
  - A new `var` expression op that falls back from step to state: it needs a new op in three evaluators and a `step ran` test
  - Keeping the top-level virtualUsers entry for a plain step: it declares a user the node never uses
  - Binding a reassigned input parameter in state like a let: every read of the parameter, its legacy inputs and destructuring would move with it, for a form `let current = data` already expresses
  - Compiling non-literal step options to an expression: the rpc node has no expression for them, and adding one means a new field for the interpreter, the graph walker and graph-to-dsl, for a value that is a literal in every workflow in the repository but one
  - Refusing array and string member reads off a value typed any (the callable helpers, or the whole list): every step result is any before types are generated, and real fields share those names; the evaluator fails such a read at run time instead
because: A compiled graph never behaves differently from the TypeScript body; what cannot be represented fails the build.
```

## Accounting for the source

After a successful translation, the Go and Rust visitors walk the parameters
and body again. Each operation must have been consumed by its translator.
Structural syntax such as a declaration or parentheses still has its children
checked individually. Only type syntax is erased wholesale. Earlier, more
specific diagnostics take precedence. An uncovered node reports its source
and position as PKU641 (PKU679 for a scenario).

This catches extra call arguments, default initializers and async predicates
that would otherwise disappear. A parallel map may use async because its
translator handles that callback. The typed member check also covers Function
helpers such as bind. The decision above for untyped receivers still applies.

The scan exposed cancellation arguments being stored as source text.
New graphs carry the constructor argument expressions in source order.
The first argument is the run id, and only the second supplies a reason.
Historical graphs with just a reason still use the current run id.
