---
type: decision
title: A DSL workflow compiles every expression to a tree, and every statement to a step or an error
description: The Go compiler writes conditions, inputs, set values, return values, names and durations as expression trees next to the old fields, turns assignments into set steps, and refuses a statement it cannot represent instead of dropping it
tags: [inspector, inspector-go, workflow, dsl, expression-tree]
---

# A DSL workflow compiles every expression to a tree, and every statement to a step or an error

Decided 2026-12-11, second step after the closed whitelist: the runtime will
execute only the compiled graph, so the graph has to carry what the body says.

```decision
chosen: The compiler emits expression trees (the format core evaluates) in new
  fields beside the old ones: inputExpr, conditionExpr, expr, outputExpr,
  durationExpr, sourceExpr, stepNameExpr, approversExpr, expiryExpr. Assignments
  (=, +=, -=, ++, --, push, obj.a.b =) and non-literal const/let become set
  steps, and a for..of body keeps every statement as a step, set or branch.
  A statement that yields no step, no literal context variable and no error is
  itself an error.
rules-out:
  - Replacing the old fields (the UI still reads condition, inputs, value)
  - Compiling to JS source text for the runtime to evaluate
  - Treating an unknown name as an input field
  - Letting a parallel loop body hold more than one step
because: A tree is data the runtime can walk without eval, and the old fields
  could not hold what they were asked to (a ternary, an accumulator, a
  computed input).
```

## Where names resolve

Innermost first: lambda parameters and loop items (`item`), step outputs
(`step`), workflow variables (`state`), the input parameter (`data`), then a
module-level const with a literal value, which is inlined. Static property
chains fold into the reference path.

## Rules worth knowing

- A literal `let x = 1` stays a context variable (a default, no node); a
  non-literal `const x = e` is a set node. A bare `let x` registers the
  variable and emits nothing.
- Expression trees and the new statement rewrites are produced for
  pikkuWorkflowFunc only; a failed tree is an error there and an absent field in
  complex workflows and scenarios.
- When the whitelist validator already reports a statement, the extractor's own
  report of it is dropped, so a mistake is named once.
- A parallel `Promise.all(items.map(...))` body is one step per item; more than
  one step, or any other statement, is PKU641.
