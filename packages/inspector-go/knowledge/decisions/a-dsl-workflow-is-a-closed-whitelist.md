---
type: decision
title: A DSL workflow body is a closed whitelist; anything outside it is PKU641
description: pikkuWorkflowFunc bodies may contain only the statements, expressions and helpers of the workflow DSL spec; everything else fails the build with a hint instead of being dropped or guessed
tags: [inspector, inspector-go, inspector-rs, workflow, dsl]
---

# A DSL workflow body is a closed whitelist; anything outside it is PKU641

Decided 2026-12-11 (DEV-258), as the first step of running every workflow as a
compiled graph: the runtime will execute only the graph, so the compiler is the
only place a workflow's meaning is decided.

```decision
chosen: Both inspectors check a pikkuWorkflowFunc body against a fixed list of
  statements, expressions and helpers. Anything not on the list is PKU641
  INVALID_DSL_WORKFLOW with a one-line fix, usually "move this into a
  function". Every name must resolve to the input, a variable declared in the
  body, a step output, a loop item or a module const with a literal value.
rules-out:
  - Silently dropping a statement the extractor does not recognise
    (`x += y`, `arr.push(y)` and non-step statements in a loop body were lost)
  - Guessing that an unknown name is an input field (a local `let refundAmount`
    compiled to `data.refundAmount`)
  - A blacklist of known-bad constructs, which grows with every new pattern
    someone writes
  - Calling helper functions, services, JSON, Date or other globals from the
    body; that work belongs in a step function
because: A whitelist has no long tail. An author, human or AI, learns one rule:
  control flow and simple expressions in the workflow, everything else in a
  function. And a build error is cheaper than a run that refunds the wrong
  amount without failing.
```

## The list

- **Statements:** step calls (`workflow.do`, `sleep`, `suspend`, `milestone`,
  `approval`, `cancel`), `const`/`let` (one per statement), assignment
  (`=`, `+=`, `-=`, `++`, `--`, `arr.push(e)`, `obj.a = e` on a declared
  variable), `if`/`else`, `switch` with literal cases, `for..of`,
  `Promise.all(items.map(async item => {...}))` (one step per item, which may be
  picked by an if/else or switch whose arms each hold one step), `return`,
  `throw`, `try`/`catch` without `finally`. `const`/`let` declarations are
  allowed inside if/else, switch cases, for..of bodies and try/catch blocks,
  scoped to the block.
- **Expressions:** literals, names, `a.b`, `a?.b`, `a[i]`, arithmetic,
  comparison, `&& || ! ??`, ternary, template strings, array and object
  literals, spread, `.length`.
- **Helpers:** `.includes .startsWith .endsWith .join .slice .split .trim
  .toLowerCase .toUpperCase .toFixed`, `String()`, `Number()`,
  `Object.keys/values/entries`, `Math.min/max/round/floor/ceil/abs`, and
  `.map/.filter/.some/.every/.find/.reduce` with a single-expression arrow.

## What the first change does and does not do

The first change (DEV-258) only adds errors. Constructs on the list that the
extractor cannot represent yet (ternary, `reduce`, assignments as `set` nodes,
`try`/`catch`) keep today's behaviour until expression trees land: some stay
rejected, and `+=`/`.push` are still dropped from the compiled graph. DSL runs
still execute by replaying the body, so the dropped parts only affect the
compiled graph (the UI, and the version-mismatch fallback). Complex workflows
and scenarios are not checked.
