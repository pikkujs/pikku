---
type: decision
title: A scenario body compiles under the DSL rules, plus the scenario calls; what it cannot convert is PKU679
description: pikkuScenario goes through the same strict extractor and whitelist as pikkuWorkflowFunc, with the scenario wire's calls as extra steps, so the runtime runs only the graph and a scenario takes no services
tags: [inspector, inspector-go, inspector-rs, scenario, workflow, dsl]
---

# A scenario body compiles under the DSL rules, plus the scenario calls; what it cannot convert is PKU679

Decided 2026-12-12, as the last step before `pikkuWorkflowComplexFunc` goes: the
runtime runs only compiled graphs, so a scenario cannot stay a body that runs
as written.

```decision
chosen: A scenario body is extracted strictly (the closed whitelist of
  [[a-dsl-workflow-is-a-closed-whitelist]]) and compiled to a graph with
  source 'scenario'. Anything it cannot convert is PKU679, worded for a
  scenario author, and the scenario is not registered.
rules-out:
  - Running a scenario's TypeScript body when the graph cannot hold it (the old
    lenient extraction recorded steps for the report and ran the body)
  - Logging, or any service, in the body: a scenario takes no services, not even
    `logger` or `config`, and `ScenarioHasServices` (PKU673) lists them all
  - Inline `scenario.do(name, async () => …)` closures and bare virtual user
    calls (`invoke`, `converse`) in the body: they move into a
    pikkuScenarioStep, whose body is ordinary code run in the CLI process
  - A virtual user that is computed (`a ?? b`, `Object.values(virtualUsers)[0]`):
    the graph names it, so only `virtualUsers.x`, or a name taken from it, is read
because: The graph is the whole meaning of a scenario. The ladder, the coverage
  report and the run all read it, and a body that quietly did more than its
  graph said would make the report a description of a different program.
```

## What compiles to what

- `scenario.do`, `given`, `when`, `then`: rpc and scenarioStep nodes, as before,
  now carrying `options.description`. The runtime calls the wire method
  (`scenario.then(...)` keeps its witnesses) with the virtual user taken from
  `wire.virtualUsers[node.virtualUser]`.
- `expectEventually`: an rpc node with `expectEventually`, a `predicateExpr`
  lambda (the same shape as `waitFor.until`), and `withinExpr` / `intervalExpr`.
- `expectError`, `expectService`, `expectScore`: nodes with `flow` of the same
  name, a literal target (`targetRpc`, `serviceMethod`, `scorer`) and an
  expression tree for each option. `expectScore` and `expectError` bind their
  result.
- `runScheduledTask`: `taskExpr`. `scenario.context.a.b = x`: a
  `scenarioContext` node with `path` and `expr`, so hooks read what the body wrote.
- `virtualUsers` in an expression is the root `["vu"]`, read from the run's
  virtual users. It exists for the guard every scenario opens with
  (`if (!virtualUsers?.shopper) throw …`), which compiles to an ordinary branch
  and fail node.
- Options of every scenario call must be an object literal with the keys that
  call takes; an unknown key, a spread or a computed key is refused rather than
  dropped.

A step name is its graph node id, so two call sites sharing one are refused (and the finalize backstop for two nodes under one id covers scenarios too), as for a DSL workflow: see [[a-dsl-workflow-never-compiles-into-a-shorter-run]].

`before` and `after` are not steps: the run extension calls them around the
pass, as before, and they may still use services and virtual users.

## Also changed for every DSL workflow

A catch binding carries `status` beside `name`, `message` and `code`. The
compilers needed no change (a binding's fields are read as item paths); the
interpreter binds it. `Boolean(x)` and `JSON.stringify(x)` with one argument are
allowed helpers in the compilers and the evaluator.
