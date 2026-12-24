---
'@pikku/cli': patch
---

`pikku changes` files a change from inside a workspace through `machine:createWorkspaceChange`, the name the control plane serves. It called `machine:createSandboxChange`, which no longer exists, so filing failed with a 404.
