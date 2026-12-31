---
'@pikku/core': patch
---

Limit the credentials an addon finds on the wire to its own. `wire.getCredential` and `wire.getCredentials` gave an addon every credential of the user, also those of the application and of other addons. An addon now finds what it declares, what `wireAddon({ credentialGrants })` lends it and what `credentialOverrides` names, the names its `credentialService` already allowed. Any other name reads as not connected.

An addon that read a credential it does not declare has to declare it, or be granted it. `wireAddon({ globalCredentials: '<reason>' })` turns the limit off for one addon.

A shared credential an addon declares is now found as well when the addon is called by other code, where only the per-user ones were.

A workflow step that runs for another user than the one who started the run reads that user's credentials, not those of the starter.

Middleware the application puts around an addon's function reads and sets credentials under the application's names. When a wiring renames a credential with `credentialOverrides`, set it under the new name. Middleware on a route that refers to an addon's function now finds the application's credentials too, except on an MCP tool that names the addon's function directly. Accessors an addon puts on its own wire no longer reach the functions it calls.

`mintCookie` mints once per HTTP response instead of once per wire object, so an application's middleware and the function it wraps give a visitor one id.
