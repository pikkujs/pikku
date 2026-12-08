---
'@pikku/cli': patch
'@pikku/inspector': patch
---

`runValidate` from `@pikku/cli/validate` works when called from your own code again. It failed with `InspectorBinaryNotFoundError`, because only `pikku` commands chose an inspector engine. It now chooses one when none is set, from `PIKKU_INSPECTOR` or the default.
