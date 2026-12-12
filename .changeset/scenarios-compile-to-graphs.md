---
'@pikku/core': patch
'@pikku/test': patch
'@pikku/knowledge': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
'@pikku/cli': patch
---

A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

- a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
- an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
- a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.
