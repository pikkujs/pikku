---
'@pikku/core': patch
'@pikku/cli': patch
'create-pikku': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A `definePlugin` action can say `state` instead of `run`: the host leaves the panel in it and calls nothing. A new lint rule, `lint.enforceCardState`, reports a function whose only job is to return a panel's `$state`.

Breaking: what an addon declared as a "thing" is now a "panel". The `things` key of `definePlugin`, of the generated screens meta and of `installedAddons` is `panels`; `StudioThing`, `StudioThingCopy` and `StudioThingMeta` are `StudioPanel`, `StudioPanelCopy` and `StudioPanelMeta`; `StudioCardHead` is `StudioPanelHead`. This is before launch, so there are no aliases or fallbacks for the old names.
