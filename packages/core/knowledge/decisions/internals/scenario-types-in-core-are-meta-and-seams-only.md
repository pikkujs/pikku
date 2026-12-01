---
type: decision
title: Core's scenario types are the meta the inspectors write and the seams the runtime plugs into, nothing else
description: A scenario's runtime, wire, config fields and feature registry are not declared by core's general types; core keeps the meta vocabulary and an augmentable wire interface, and the scenario runtime declares the rest
tags: core, scenarios, packaging
---

# Core's scenario types are the meta the inspectors write and the seams the runtime plugs into, nothing else

The scenario runtime is leaving `@pikku/core` for `@pikku/test`, so core's
general types stop naming it. What stays is what a non-scenario reader needs:

- **Meta vocabulary** (`wirings/workflow/scenario-meta.types.ts`):
  `ScenarioStepPhase`, `ScenarioSurface`, and
  `FeatureMeta`/`FeaturesMeta`, with `ScenarioStepMeta` in the workflow DSL types.
  They are exported from `@pikku/core/workflow`, so the TypeScript inspector
  needs no scenario package. `FunctionMeta` keeps `scenario` and `scenarioStep`: the app
  bootstrap, the deploy analyzer and the virtual-user catalogue read them.
  `scenarioStepKind` is not core's: every step, whatever its kind, carries
  `scenarioStep: true` (both inspectors derive the two from one lookup), so the
  catalogue withholds platform and addon steps through the flag, and a core test
  pins it. The rest of a step's meta
  (`ScenarioFunctionMeta`) is read only by scenario tooling.
- **`PikkuWire` has an unconstrained `TypedScenario` slot that defaults to
  `any`**, and `scenarioStep` and `browser` come from `PikkuWireExtensions`,
  which the scenario runtime augments. The default is `any` and not `never`
  because the generated function types constrain a typed wire against the
  default wire: a `never` slot rejects every generated `TypedScenario<Out>`.
  The generator fills the slot by position, so the generic cannot move.
- **Function config fields** (`before`, `after`, `skip`, `surfaces`,
  `requiresVirtualUser`) are `ScenarioFunctionConfigFields`, typed by the
  generated `pikkuScenario` and `pikkuScenarioStep` configs. A plain function that
  sets one now fails type-checking.
- **The feature registry** is not in `pikkuState`. It lives on `globalThis` under
  `Symbol.for('@pikku/test/features')`: the CLI and the generated scenario code
  can load different copies of the module, and a module-level map would give
  each its own, which is how `pikku scenario list` would see no features.

The rpc-runner refusal of `scenarioStep` functions and the meta reads in
`MetaService` and `WiringService` stay, because dropping them would make a
scenario step externally invocable
([scenario step functions are never externally invocable](../security/scenario-step-functions-are-never-externally-invocable.md))
and break the merge of scenario meta
([scenario meta lives apart from app meta](scenario-meta-lives-apart-from-app-meta-but-merges-when-read-off-disk.md)).
