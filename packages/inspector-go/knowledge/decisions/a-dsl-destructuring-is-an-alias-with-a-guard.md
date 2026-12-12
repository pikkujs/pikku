---
type: decision
title: A DSL destructuring is an alias of a path, guarded where it would throw
description: const { a } = data and const { a } = await workflow.do(...) compile to no variable; every read of a is the path it names, and a guard branch throws the TypeError the statement would
tags: [inspector-go, inspector-rust, workflow, dsl, diagnostics]
---

# A DSL destructuring is an alias of a path, guarded where it would throw

Decided 2026-12-12. `const { a, customer: { id } } = data`, the same pattern
in the input parameter (`async (_s, { a }, { workflow })`), and
`const { total } = await workflow.do(...)` compile.

**A destructured name is an alias.** It gets no key and no state: every read
of `a` compiles exactly as `data.a` would (`["data","a"]`), `{ b: renamed }`
reads `data.b`, a nested pattern reads the nested path. A step result is bound
as `const result = await workflow.do(...)` would be, under a fresh key
(`freshKey`: `result`, `result_2`, ..., never an identifier of the source
file, so graph-to-dsl prints it as a variable that compiles back to itself),
and each name reads a path into `["step", key]`. The input and a step result
cannot change in a DSL body (no assignment reaches them), so a read later is
the value the destructuring copied. A name resolves to its alias through the
checker's symbol (`aliasOf`), before loop items, catch bindings and keys, so
shadowing in blocks, loops, lambdas, catch and switch follows TypeScript's
scopes. Its `keyOf` is a `\x00alias:` key no variable lookup can match.

**It throws where the statement would.** JavaScript throws a `TypeError` at
the destructuring when an object of the pattern is null or undefined; an
alias read would throw only later, after steps the body never ran. So each
destructuring also emits one `branch`: an arm per object of the pattern, in
the order JavaScript reads them, `if (obj == null) throw new TypeError(...)`
with V8's message (`Cannot destructure property 'a' of 'data' as it is
undefined.`, `'(intermediate value)'` for a step result, `Cannot read
properties of null (reading 'id')` for a nested object). For the input
parameter's own pattern, where V8 names the value, not a variable, the label
is chosen at run time: `'object null'` or `'undefined'`. For a step result it
follows the step (`trailing`, drained by `extractCheckedAll`). graph-to-dsl
prints it as the `if`/`throw` it is, which compiles back to the same nodes.

**Refused (PKU641), each with what to write instead:** a default (`{ a = 1 }`
applies only on undefined, and the expression language has no exact form for
it), a rest element, an array pattern (except the existing
`const [a, b] = await Promise.all([...])`), `let`/`var` destructuring (an
alias is read-only), a computed key, binding `workflow` or `scenario` (step
calls are recognised by that name), destructuring any other value (a
property path, `workflow`, a waitFor/approval/Promise.all result), a
`__proto__`, `constructor` or `prototype` key (core refuses those reads),
destructuring the input parameter when the body assigns to it anywhere (an
alias of `data` would not follow the new value), assigning to a destructured
name, and destructuring inside a parallel body (its one
result binds to one name).

`workflow.runId` and `workflow.name` (`scenario.*` in a scenario) compile to
`["wire","runId"]` and `["wire","name"]` when the object is the third
parameter's own binding; core always treats both as readable on the run's
wire, next to what a run extension declares.

```decision
chosen: A destructured name is an alias of the path it names plus a guard branch that throws the statement's TypeError; refuse what an alias cannot mean exactly.
rules-out:
  - Compiling each name to a state `set` at the statement: it would hold a copy in workflow state and add one node per name, for values that cannot change
  - Aliases without a guard: a null or undefined object would run the steps after the destructuring before failing
  - Supporting defaults with `??`: `??` also replaces null, a default only undefined
because: A compiled graph never behaves differently from the TypeScript body; what cannot be represented fails the build.
```
