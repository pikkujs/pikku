---
'@pikku/core': patch
'@pikku/cli': patch
---

An addon's function can run the addon's own agent by its name: `rpc.agent.run('helper')` was "AI agent not found" unless the app had one of that name.

An addon without a service factory can read the variables and credentials it declares. They were refused with "Access denied".
