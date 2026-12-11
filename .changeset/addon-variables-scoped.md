---
'@pikku/core': patch
'@pikku/cli': patch
---

An addon now reads only the variables it declares. Before, `variables.get` and `getAll` returned any environment variable, including the ones holding the app's secrets, and `set` and `delete` were open. Lend more with `variableGrants` on `wireAddon`, or hand over everything with `globalVariables: '<reason>'`.
