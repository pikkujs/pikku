---
type: overview
title: Decisions
description: Rules chosen in inspector-go, and what each one rules out
---

# Decisions

A rule that was chosen, and what it rules out.

<!-- pikku:knowledge-index -->

- [The TypeScript inspector engine is retired; Go is the reference, Rust is selectable](the-typescript-inspector-engine-is-retired.md) — A native binary does all analysis and finalize (Go is the reference, Rust is selectable), @pikku/inspector keeps only its TypeScript-free parts and depends on no typescript package
- [Analysis and finalize meet at a serialized state](analysis-and-finalize-meet-at-a-serialized-state.md) — Everything that needs the checker runs in analysis and is written into the state as plain data; finalize reads only that data and never loads typescript
- [Mapped-type property order follows Strada's type ids, not source order](union-and-property-order-follow-type-ids.md) — A mapped type's properties are reordered by the ids of the key literals they came from, and the Go engine makes the checker calls TS makes so those ids come out in the same order
- [Zod schemas convert in QuickJS inside the binary, Node only as a fallback](zod-schemas-convert-in-quickjs.md) — esbuild bundles the schema modules with stubbed package imports and QuickJS runs the real z.toJSONSchema; a schema that touches a stub goes to Node, or is an error without it
- [A wire* call inside a function is a build error (PKU367)](wirings-are-top-level.md) — One setup-sweep visitor refuses every Pikku wire* call that has an enclosing function, instead of each wire visitor checking for itself
- [A list function's input schema is generated from ListInput, and generated unknown or never is PKU492](a-list-function-input-schema-is-generated-from-listinput.md) — group_functions reads the real ListInput<F, S> off the pikkuListFunc call and CheckGenerated flags any unknown or never node the source did not declare
- [An attention func is invoked by name, with a contract the inspector declares](an-attention-func-is-invoked-by-name.md) — pikkuAttentionFunc is an internal RPC, never exposed, whose input and output types the inspector writes itself
- [An app's pikkuServices does not build an internal service (PKU726)](internal-services-come-from-the-platform.md) — A CoreSingletonServices key the app's factory returns must be the host's value or a wrapper of it; only jwt and messagingHost are exempt, and addon factories are not checked
- [A workflow queue option is read as numeric literals](a-workflow-queue-option-is-numeric-literals.md) — queue: { batchSize: 2 } on pikkuWorkflowFunc lands on the graph meta and the wf-orchestrator-* queue meta config

<!-- /pikku:knowledge-index -->

- [A DSL workflow body is a closed whitelist; anything outside it is PKU641](a-dsl-workflow-is-a-closed-whitelist.md) — pikkuWorkflowFunc bodies may contain only the statements, expressions and helpers of the workflow DSL spec; everything else fails the build with a hint instead of being dropped or guessed
- [A graph workflow's nodes and config are closed too; anything the extractor cannot read is PKU646](a-graph-workflow-config-is-closed-too.md) — pikkuFlow is read against a fixed set of keys, options and value shapes; whatever the extractor cannot represent fails the build with PKU646 instead of being skipped
- [A DSL workflow compiles every expression to a tree, and every statement to a step or an error](a-dsl-workflow-compiles-to-expression-trees.md) — conditions, inputs, set values, names and durations become expression trees beside the old fields; an unrepresentable statement is PKU641, never dropped
- [A DSL workflow never compiles into a graph that stops early](a-dsl-workflow-never-compiles-into-a-shorter-run.md) — A trailing if, switch or try links every arm to the continuation, and two call sites sharing a step name are PKU641, because either one ends the run silently
- [A DSL destructuring is an alias of a path, guarded where it would throw](a-dsl-destructuring-is-an-alias-with-a-guard.md) — const { a } = data and const { a } = await workflow.do(...) compile to no variable; every read of a is the path it names, and a guard branch throws the TypeError the statement would
- [A DSL workflow refuses what its graph would read differently from its body](a-dsl-workflow-refuses-what-its-graph-would-misread.md) — the input is reassigned only at the top, a function name and step options are literals, a sleep duration is an expression, an inherited member read is refused, and a let holding a step result lives in state

- [A scenario body compiles under the DSL rules, plus the scenario calls; what it cannot convert is PKU679](a-scenario-compiles-under-the-dsl-rules.md) — pikkuScenario goes through the same strict extractor and whitelist as pikkuWorkflowFunc, with the scenario wire's calls as extra steps, so the runtime runs only the graph and a scenario takes no services
- [A function written inline in a wiring declares its unknowns as a named one does](an-inline-wiring-function-declares-its-unknowns-too.md) — PKU492 leaves alone the places an inline function's own types say unknown; before, every unknown in one was a PKU492, and Pikku's generated webhook routes are inline, so no app with a webhook source could publish
