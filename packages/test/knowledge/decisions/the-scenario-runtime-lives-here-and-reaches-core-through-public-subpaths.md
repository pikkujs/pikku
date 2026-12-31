---
type: decision
title: The scenario runtime lives in the test package and reaches core only through published subpaths
description: PikkuScenarioService, features, the run store and the coverage reader are here; core keeps the meta vocabulary and the seams, and a project that declares no scenario never needs this package installed
tags: [test, core, scenarios, packaging]
---

# The scenario runtime lives in the test package and reaches core only through published subpaths

`@pikku/test/scenario` (the runner, `PikkuScenarioService`, `addFeature` and
`getFeatures`, `pollUntil`, the wire and meta types), `@pikku/test/scenario/coverage`
and `@pikku/test/scenario/run-store` (`FileScenarioRunStore`, which imports no
`node:test` so Pikku Studio can use it) used to be `@pikku/core/scenario` and its
siblings. Nothing in a deployed app imported them: the runtime was already
installed through `WorkflowRunExtension`, held out of the app bootstrap by the
scenario partition, and filtered from deploy units. What moved is the type
surface and the code, and what this decision pins is how they relate to core.

- **Core is reached only through published subpaths.** The files import
  `@pikku/core/workflow`, `/function`, `/state`, `/utils`, `/errors`, `/scheduler`,
  `/services`, `/virtual-user`. `PikkuRawWire` is not exported, so the service
  derives it from `WorkflowRunExtension['decorateRunWire']`, and a step target
  that is not a string throws this package's own `ScenarioStepNameNotString`
  rather than core's workflow error. A new need is met by exporting from a
  barrel, or by a copy here; core has no private subpath for it.
- **The feature registry is a `Symbol.for('@pikku/test/features')` global.** The CLI
  loads the user's scenario bootstrap from the user's `node_modules` while this
  package resolves next to the CLI, so two copies of the module can run in one
  process. A module-level map would give each its own and `pikku scenario list`
  would see no features. Core's `pikkuState` uses the same trick for the same
  reason; the registry is no longer in it.
- **The wire is extended by augmentation.** `scenarioStep` and `browser` are added
  to core's `PikkuWireExtensions` with `declare module '@pikku/core/types'`, so a
  project that never imports this package has neither on its wire. A type test
  pins that the augmentation lands through the re-export.
- **A project that declares no scenario, feature or step does not need this
  package.** The CLI emits the `#pikku/scenarios` barrel that imports it only
  then; otherwise it emits a stub whose `TypedScenario` is `never`, so
  `tsc` in a project that only has virtual users does not look for it.
  `@pikku/cli` depends on this package; `@pikku/playwright` takes it as a peer.
  The surface doc is generated from two projects that declare nothing, so
  `packages/cli/build.sh` runs their codegen with `PIKKU_FULL_SCENARIO_BARREL=1`,
  which asks for the full barrel; without it the shipped doc loses `pikkuScenario`,
  `pikkuFeature` and the step definers, and the documented-keys floor in
  `surface-quality.test.ts` drops below 80%.
  Bootstrap is the exception: it has inspected nothing, so it cannot know what the
  project declares, and the first full inspection imports the step files to read
  their zod schemas. It writes the full barrel wherever `@pikku/test` resolves,
  and the pass after that inspection writes the one that stays.
  `pikku all` and the inspecting `pikku db` commands do the same to a stub an
  earlier run left, so a project can add its first step, but only when a source
  file names a scenario definer: rewriting the stub of a project with none costs
  a third inspection on every warm run. A standalone `pikku bootstrap` leaves the
  full barrel until the next `pikku all`.
- **The error classes register on import**, as they did from core, so
  `package.json` lists `scenario/pikku-scenario-service.js` in `sideEffects` and a
  test fails when that list and the modules calling `addError` at the top level
  disagree.

- **A deployed bundle carries none of it.** `verifiers/test-package` plans a
  standalone deploy of a project with a step, a scenario and a feature and reads
  the minified `bundle.js`: no `@pikku/test`, no `node:test`, no scenario or suite
  class or message, none of the authored scenario names, with a core error class
  and the app's own function as controls so the check cannot pass on an empty
  bundle. It pins an invariant the scenario partition already kept; it did not
  fail before the move.

**What this rules out:** a core dependency on this package (the boundary script
fails it), a deprecation re-export of `@pikku/core/scenario` (core would have to
import this package), and a deep import into a core `dist` path from here.
