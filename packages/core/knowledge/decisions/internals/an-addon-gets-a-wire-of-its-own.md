---
type: decision
title: An addon gets a wire of its own
description: An addon ran on the app's wire, with the app's credentials, rpc and workflow on it. Its code now gets a wire made for it on top of the app's
tags: [addons, credentials, rpc, workflow]
---

# An addon gets a wire of its own

When `runPikkuFunc` runs an addon's function, `createAddonWire`
(`packages/core/src/function/addon-wire.ts`) makes a wire with the app's as its
prototype. Everything the app's wire has can be read on it. Four things are the
addon's own:

- **credentials**: what it declares, is granted or has overridden. Any other name
  is refused, as it is by the addon's `credentialService` and by the broker
- **`rpc`**: calls as the addon
- **`workflow`**: runs what the addon may run as a step
- **`addonNamespace`**

The addon's function, permissions, middleware and wire services factory get this
wire. The app's own code around the call keeps the app's wire: its global
middleware, its HTTP groups, what it puts on the addon by tag or on a route to
it, and its wire services factory.

A call the addon makes starts from the app's wire again (`appWireOf`), so the next
function finds its own credentials and not those of the addon that called it. The
token of a remote addon and the key an agent runs on are read there too.

A value is read as the app declares it, also when the addon declares it
otherwise: whether it is the user's or the deployment's is up to who owns it.
`setCredential` during a call is seen by both under the name the app gave it.
Accessors the app or a host puts on the wire are used as they are, within the
addon's names.

Because the app's wire is the prototype, `{ ...wire }` in an addon copies only the
addon's own part. Pass the wire on instead. What an addon assigns to its wire
stays there: signing a user in goes through `setInitialSession`.

**This is not a security boundary.** An installed addon is trusted code: it can
import core's state. These limits keep it from depending on something it did not
declare, so that it works the same installed and isolated. Code that is not
trusted runs behind the broker.

**What this rules out:** handing an addon something by having it on the caller's
wire, and code in core against an addon that tries to get round this.
