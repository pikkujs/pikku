---
'@pikku/test': patch
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/playwright': patch
'@pikku/inspector': patch
'@pikku/deploy': patch
'@pikku/skills': patch
---

The scenario runtime moved from `@pikku/core` to `@pikku/test`.
`@pikku/core/scenario`, `@pikku/core/scenario/coverage` and
`@pikku/core/services/file-scenario-run-store` are now
`@pikku/test/scenario`, `@pikku/test/scenario/coverage` and
`@pikku/test/scenario/run-store`, and core no longer ships the scenario
service, features, polling helpers or run store. A project that declares a
scenario, a feature or a step installs `@pikku/test` as a dev dependency and
reruns `pikku all`; a project that declares none gets a `#pikku/scenarios`
barrel that imports nothing from it. Upgrade `@pikku/cli` and `@pikku/core`
together and rerun `pikku all`: an older CLI writes a barrel that imports
`@pikku/core/scenario`, so the new core with the old CLI fails `tsc`. `@pikku/cli` depends on `@pikku/test` and
`@pikku/playwright` takes it as a peer dependency, so a driver that augments
`PikkuBrowserWire` targets `@pikku/test/scenario`. Core keeps the meta
vocabulary the inspectors write (`ScenarioStepMeta`, `ScenarioSurface`,
`FeaturesMeta`, exported from `@pikku/core/workflow`) and the
`PikkuWireExtensions` seam. `scenarioStepKind` moved from core's function meta
to `ScenarioFunctionMeta`. Apps keep importing the scenario surface from
`#pikku/scenarios`.

`resetPikkuState()` now also empties the middleware, permission and channel-middleware
caches built from the registry it discards, and `@pikku/core` no longer has an
`internal/test-kit` subpath: `@pikku/test` carries its own copies of what it
measured core with.
