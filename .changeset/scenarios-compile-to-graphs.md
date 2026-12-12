---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
'@pikku/cli': patch
---

A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. Both compilers give `expectEventually` (with its predicate), `expectError`, `expectService`, `expectScore`, `runScheduledTask` and `scenario.context` writes their own graph nodes, and read `virtualUsers.x` in a guard. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

- a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
- an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
- a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused.

For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.
