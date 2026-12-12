---
type: decision
title: A scenario body compiles under the DSL rules, plus the scenario calls; what it cannot convert is PKU679
description: pikkuScenario goes through the same strict extractor and whitelist as pikkuWorkflowFunc, with the scenario wire's calls as extra steps, so the runtime runs only the graph and a scenario takes no services
tags: [inspector, inspector-go, inspector-rs, scenario, workflow, dsl]
---

# A scenario body compiles under the DSL rules, plus the scenario calls; what it cannot convert is PKU679

Decided 2026-12-12, as the last step before `pikkuWorkflowComplexFunc` went
([[a-workflow-runs-only-from-its-compiled-graph]]): the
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

Core knows one node for all of it, and nothing about scenarios:

```json
{ "flow": "wireCall", "method": "expectService", "args": [<expr>, …], "options": <expr>, "outputVar": "x", "stepName": "…" }
```

The interpreter evaluates `args` (and `options`, appended last) with the
ordinary expression evaluator and calls `wire[method](...)`, binding the result
to `outputVar` or, with `returns`, making it the workflow's output. An argument may be a
lambda expression, which becomes a function the method calls back
(`expectEventually`'s predicate). Three gates decide whether a method may be called: the graph lists it in its
`wireMethods`, the run extension declared it when it decorated the wire
(`decorateWorkflowWire` returns `{ methods, readable }`), and the wire holds it
as its own function. A plain workflow's wire is never decorated, and a graph that
names `getRun` or `__defineGetter__` fails. The `["wire", prop, …]` root reads
only the properties the extension declared `readable`, and never a function.
Each call of a lambda argument is its own evaluation with its own budget. That is all core does; what a method means lives in
the run's wire extension, which for scenarios is `@pikku/test`.

- **Allowlist.** Only the scenario API compiles to a `wireCall`: `do`, `given`,
  `when`, `then`, `expectEventually`, `expectError`, `expectService`,
  `expectScore`, `runScheduledTask` and `setContext` (a
  `scenario.context.a.b = x` write, as `[["arr","a","b"], x]`). The scenario's
  meta and graph record the set it uses as `wireMethods`. A DSL workflow that
  carries a `wireCall` is refused at finalize, though the extractor cannot
  produce one.
- **Options are one expression**, `["obj", ["virtualUser", "shopper"],
["times", 0], …]`. `virtualUser` is the literal name the compiler resolved from
  `virtualUsers.x`; the scenario runtime turns the name into the run's client
  and fails the step, naming it, when the run was not given one. Falsy values
  are values (`times: 0`).
- **Retries are the method's.** The node adds none: given, when, then and the
  expectations default to no retries in `@pikku/test`, and `do` keeps the
  engine's default. A call can still say `retries` in its options.
- **A guard** (`if (!virtualUsers?.shopper) throw …`) compiles to an ordinary
  branch reading the root `["wire","virtualUsers", …]`, a generic read of a
  property of the run's wire that the scenario runtime exposes.
- `runScheduledTask` is one recorded step, so a resumed run replays it instead of
  firing the task again; `setContext` is an in-memory write that a replay
  re-applies from the same memoised results. A context path through
  `__proto__`, `constructor` or `prototype` is refused.
- A run whose graph has `wireCall` nodes, a `scenario` source or node kinds the
  interpreter does not run (an older compiler's graph) cannot resume on another version of its
  definition (`VERSION_CONFLICT`): the pass that resumes a version has no run
  extension to provide the methods. This keys off the nodes, with the one existing `scenario` source value as well.
- Options of every scenario call must be an object literal with the keys that
  call takes; an unknown key, a spread or a computed key is refused rather than
  dropped.

`before` and `after` are not steps: the run extension calls them around the
pass, as before, and they may still use services and virtual users.

A step name is its graph node id, so two call sites sharing one are refused (and the finalize backstop for two nodes under one id covers scenarios too), as for a DSL workflow: see [[a-dsl-workflow-never-compiles-into-a-shorter-run]].

## Also changed for every DSL workflow

A catch binding carries `status` beside `name`, `message` and `code`. The
compilers needed no change (a binding's fields are read as item paths); the
interpreter binds it. `Boolean(x)` and `JSON.stringify(x)` with one argument are
allowed helpers in the compilers and the evaluator.
