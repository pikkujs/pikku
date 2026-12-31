---
'@pikku/cli': patch
---

`wireTriggerSource` accepts a trigger that an addon ships. It runs with the addon's own services, but the generated types asked for the app's, so wiring one was a type error.
