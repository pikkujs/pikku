---
type: decision
title: A compiled DSL workflow is written back as source, and the source must compile to the same graph
description: graphToDslWorkflow prints a workflow graph as a pikkuWorkflowFunc or pikkuScenario body, refuses a graph the compiler could not have produced, and a verifier compiles the output with the real inspector and compares
tags: [inspector, workflow, dsl, graph, round-trip]
---

# A compiled DSL workflow is written back as source, and the source must compile to the same graph

Decided 2026-12-12. `deserializeGraphWorkflow` writes a graph as
`pikkuWorkflowGraph` code, which is a different program from the DSL body the
graph came from. `graphToDslWorkflow` (`packages/inspector/src/utils/workflow/dsl/graph-to-dsl.ts`)
writes it back as the body.

```decision
chosen: Print a `source: 'dsl'` or `'scenario'` graph as the DSL source that
  compiles to it, from the expression trees (`expr`, `conditionExpr`,
  `inputExpr`, …) and the links, never from the legacy text fields. A graph the
  compiler could not have produced throws GraphNotStructuredError; a node kind
  with no construct throws GraphToDslError naming the node.
  `graphToWorkflowCode` falls back to the graph form on the first, never on the
  second. `verifiers/workflow-roundtrip` compiles every DSL workflow and
  scenario in the repository, writes it back, compiles the result with the Go
  inspector and compares the two graphs.
rules-out:
  - Emitting code that approximates a node (an `inline` step, a `wireCall`
    outside a scenario, a virtual user on a DSL step): the output would compile
    to a different run
  - Reading source text back out of `expression`, `condition.expression`,
    `sourceVar`, `input` or a return's `outputs`: they are what the author
    typed, and the trees beside them are the meaning
  - A fixed snapshot of expected source: the real compiler is the oracle
because: The compiler is the only place a workflow's meaning is decided, so
  the strongest check on it is that its output can be turned back into source
  that it compiles to the same output.
```

## Mapping

| Graph | Source |
| --- | --- |
| function node | `[const x =] await workflow.do(name, 'rpc', input, { retries, retryDelay, compensate: false })`; `returns` is `return await …` |
| `branch` | `if / else if / else`; an arm with no `entry` is an empty block |
| `switch` | `switch`; labels sharing an entry are stacked, a label with no entry is `case x: break`, labels that share the default's entry (or `next`, with no default) are stacked with nothing under them |
| `try` | `try { } catch (e) { }`, `catch { }` with no `errorVar` |
| `parallel` | `await Promise.all([workflow.do(…), …])`, destructured when every member binds, assigned when the node does |
| `fanout` sequential | `for (const item of source) { }` |
| `fanout` parallel | `await Promise.all(source.map(async (item, i) => { … }))`, `after` sets as assignments, `itemResultExpr` as the trailing `return` |
| `sleep`, `suspend`, `milestone` | `workflow.sleep(name, duration)`, `workflow.suspend(reason)`, `workflow.milestone(name)` |
| `waitFor` | `workflow.waitFor(name, { check, input, until, every, timeout })` |
| `approval` | `workflow.approval(reason, { approvers, expiry, approverScope, schema })`, with an import of the schema its `schemaKey` (`file#name`) names |
| `set` | a declaration, an assignment, `+=`, `-=`, `++`, `--`, `push` or a property assignment, chosen by `value`, `expression` and the shape of `expr` |
| `filter`, `arrayPredicate` | `const x = source.filter / some / every(…)` |
| `return`, `fail`, `cancel` | `return expr`, `throw new Name(message)`, `throw new WorkflowCancelledException(reason)` |
| `wireCall` | `scenario.do / given / when / then / expectEventually / expectError / expectService / expectScore / runScheduledTask(…)`, `setContext` as `scenario.context.a.b = x`; `virtualUser` as `virtualUsers.name` |
| `context` | `let` (or `const` for a scalar the compiler typed by its literal) at the top |

## Shape rules the generator relies on

- An arm, case or loop body is the chain of `next` links from its entry up to
  the construct's own `next`, which is where every arm was linked
  (`linkChain`). A try block and a loop body end at their own tail.
- A chain that ends early inside an arm, a node reached twice, a second entry
  and an unreachable node are not structured. These are exactly the graphs the
  compiler produced before #2716: run against the pre-fix compiler, the nested
  `if` (continuation lost), a step after `try` (run twice) and an empty `if` arm
  (dropped) are all refused. Duplicate step names and switch fallthrough compile
  to a valid-looking graph and are only caught by the compiler's own checks.
- A variable declared in one arm and read after it, or declared in two switch
  clauses, is declared bare before the construct (`let x`), since `let x` then
  `x = …` compiles to the same `set` and a case clause shares its switch's
  scope. At the top level a literal assignment needs the bare `let` too: a
  top-level `let x = 1` is a context default, not a node.
- A literal array a loop iterates is a module-level `const`, because the
  compiler inlines the constant into `sourceExpr` and refuses an inline literal
  as the iterable.

## What a comparison leaves out

The workflow's own `queue` config must survive the round trip. Dropping
`queue: { batchSize: 2 }` changes how many runs the orchestrator can advance
at once. A queue trigger in `wires` is declared separately.

`verifiers/workflow-roundtrip` reports two levels. Identical means the whole
graph, hashes included, is equal. Identical but for source text means equal
once these are dropped, each of which is source text or a hash of it:

- `wires` on the graph: triggers come from `wireWorkflow` calls beside the
  workflow, not from its definition
- `graphHash`, `stepHash`: hashes of the content below
- `expression` on any node: the right-hand side, condition, switch subject or
  duration as typed (`x!`, `x as any`, line breaks, a constant's name)
- `sourceVar`: the iterated path as typed; a module constant keeps its name here
- `input` on a function node and `outputs`, `spread` on a return: the legacy
  per-key reading of the source text; `inputExpr` and `outputExpr` carry the
  meaning and are compared

## What cannot be written back

- A virtual user on a plain DSL step (`virtualUser: virtualUsers.bob`): the
  graph keeps the names in `virtualUsers` and not which step named which, so it
  throws. A scenario keeps the name in the node's options and round-trips.
- `inline` steps (complex workflows) and hand-built or n8n graphs: the first
  is an error, the second falls back to `pikkuWorkflowGraph`.

## Refusals for graphs that are not compiler output

A hand-built or edited graph throws rather than print code that means something
else: a switch label that would fall into a later case, one name bound in two
namespaces (`state`, `step`, `item`, lambda parameters all print as a bare
name), a name that shadows what the source relies on (`workflow`, `Promise`, the
wrapper, the schema imports), a `wire` root other than a scenario's
`virtualUsers`, a step name that differs from its name expression, a parallel
loop body of more than one step or a `resultVar` its step does not bind, a sleep
with no duration, and a step after a `return`. A workflow variable a step result
is later assigned to (`let x = false` then `x = await workflow.do(…)`) is the one
name the compiler legitimately reads as `state` and then as `step`.

The generated source is meant to be recompiled, not run natively: the
expression evaluator and JavaScript differ on `?.b.includes` of an undefined
value, `__proto__` keys in an object literal, and `v++` or `push` on a value
that is not a number or array or is aliased.

## Found by it

A `const` context variable with a scalar literal (`const n = 5`) is recorded as
type `object` (the literal type `5` is not `number` to `inferSimpleType`), where
`let n = 5` is `number`. The generator writes the `const` form for such a
variable so the type survives.
