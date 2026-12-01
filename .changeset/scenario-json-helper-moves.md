---
'@pikku/core': patch
'@pikku/test': patch
'@pikku/cli': patch
---

`postScenarioJson` and `ScenarioJsonRequest` are scenario-authoring helpers, so they moved from `@pikku/core/virtual-user` to `@pikku/test/scenario`. The generated scenario barrel re-exports them from there; the barrel of a project with no scenarios no longer carries them.
