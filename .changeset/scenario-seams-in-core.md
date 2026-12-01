---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
---

Scenario-only declarations left core's general types, ahead of the scenario
runtime moving to `@pikku/test`. `CorePikkuFunctionConfig` no longer carries
`before`, `after`, `skip`, `surfaces` or `requiresVirtualUser` (they are
`ScenarioFunctionConfigFields`), `FunctionMeta` no longer carries
`scenarioStepSurfaces`, `scenarioStepRequiresVirtualUser`, `scenarioStepAddon` or
`scenarioStepTemplate` (they are `ScenarioFunctionMeta`), `PikkuWire`'s scenario
slot is unconstrained and `scenarioStep` and `browser` come from the augmentable
`PikkuWireExtensions`, and the feature registry is no longer in `pikkuState`
(`getFeatures()` reads it). `@pikku/core/scenario` stops re-exporting
`createCookieJar` and the HTTP response types, which live on
`@pikku/core/virtual-user`. The meta JSON the inspectors write is unchanged.
