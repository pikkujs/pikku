---
'@pikku/core': patch
---

Give an addon a wire of its own. Its function, middleware, permissions and `createWireServices` ran on the app's wire.

- **Credentials**: `wire.getCredential`, `getCredentials` and `setCredential` cover what the addon declares, what `credentialGrants` lends it and what `credentialOverrides` names. Any other name is refused with an error, as the addon's `credentialService` already did. They gave it every credential of the user. Declare or grant what an addon reads, or turn the limit off with `globalCredentials: '<reason>'`.
- **Calls**: `wire.rpc` calls as the addon before its function runs too. An addon's function that a route reaches directly is held to `uses`.
- **Types**: a credential is read as the app declares it. A shared one is found when other code calls the addon.

The app's own middleware and wire services keep the app's wire. Middleware that sets a credential the wiring renames with `credentialOverrides` has to use the new name.

In an addon, pass `wire` on instead of spreading it, and sign a user in with `setInitialSession`: what an addon assigns to its wire stays there. `wire.workflow` is read-only for it. `wire.addonNamespace` is set on the addon's wire only.

An MCP tool that names one instance of a package wired more than once runs as that instance. A workflow step that runs for another user than the one who started the run reads that user's credentials. `mintCookie` mints once per HTTP response instead of once per wire.
