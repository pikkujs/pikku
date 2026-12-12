---
'@pikku/core': patch
---

An addon's `variableGrants` and `globalVariables` now hold when its instance is resolved by namespace (an RPC or an HTTP route of the addon). They were dropped there, so every such call that read a granted variable failed with "Access denied to variable".
