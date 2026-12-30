---
'@pikku/core': patch
---

An addon's function can run the addon's own agent by its name: `rpc.agent.run('helper')` was "AI agent not found" unless the app had one of that name.

An addon whose per-call service is typed in `SingletonServices` gets it again. Its functions were marked as needing no `createWireServices`, so the service was `undefined`. Published addons work without an update.
