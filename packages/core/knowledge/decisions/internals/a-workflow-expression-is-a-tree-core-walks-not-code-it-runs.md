---
type: decision
title: A workflow expression is a tree core walks, not code it runs
description: The inspector compiles conditions, assignments, inputs and return values to a small JSON operator tree, and core evaluates it with a fixed operator table; nothing is eval'd
tags: workflow
---

# A workflow expression is a tree core walks, not code it runs

The DSL compiler used to copy conditions and assignments into the compiled
graph as JavaScript source text. A runtime could only run that text with
`eval`, which Cloudflare forbids and which would run any code a tampered graph
holds.

`evaluateExpression` (`graph/workflow-expression.ts`) walks a JSON tree
instead. Arrays are operator nodes (`["+", ["state","total"], 1]`), JSON
scalars are literals, and the references are `data`, `state`, `step` and
`item`. Each operator is implemented with the JavaScript operator it stands
for, so a result matches what the source would have computed.
`inspector-parity/fixtures/workflow_expr/cases.json` pins that: the Go
compiler's test compiles each source to a tree, and core's test evaluates each
tree and compares it with JavaScript evaluating the same source.

```decision
chosen: A closed operator table evaluated in core. The inspector only parses
  and emits trees; it never computes a value.
rules-out:
  - eval / new Function at runtime
  - An existing expression language (CEL, JSONata, JSON Logic): each has its
    own syntax and semantics, while authors write TypeScript
  - Evaluating in the inspector, so two languages would own the semantics
because: One evaluator in one language keeps the semantics in one place, and
  a fixed table means a tampered graph can do no more than a tampered rpcName.
```

## Safety

- `validateExpression` runs before a tree is used: known operators, methods
  and functions only, lambdas only as array-helper arguments, depth at most 64,
  at most 10 000 nodes.
- Reads are own properties only (plus `length`). `__proto__`, `constructor`
  and `prototype` are refused as path keys and as `assoc` targets.
- Object literals and `assoc` define keys as data, so `__proto__` is a key,
  not a prototype write.
- At most 1 000 000 evaluation steps per tree, strings at most 1 MB, arrays at
  most 100 000 elements.

The format is versioned by addition only: an operator's behaviour never
changes, and none is removed while a stored graph may still use it.
