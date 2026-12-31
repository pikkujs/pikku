---
type: decision
title: An addon finds only its own credentials on the wire
description: The credentialService was limited per addon and wire.getCredential was not, so an addon could read every credential of the user it was called for
tags: [addons, credentials, rpc, security]
---

# An addon finds only its own credentials on the wire

`wire.getCredential`, `wire.getCredentials` and `wire.setCredential` are made
for the package whose function runs. The application's own functions see all of
the user's credentials. An addon sees those it declares, is granted, or has
overridden: the same names its `credentialService` allows.

The accessors used to be made once, by whichever function ran first, and passed
on with the wire. An addon therefore read the application's credentials and
those of the addon that called it.

Any other name reads as not connected and does not throw. An addon may ask for a
credential to find out whether it is there, and a name it may not read must not
tell it that the user has it.

A credential the app lends is read as the app declares it. What the
addon declares does not change that: reading the user's store would let a user
replace a value the deployment owns.

What is set during a call is shared by the views under the app's name for it. A
name an addon sets without being allowed it stays with that addon. An addon
that has overrides reads the store at every call, so that a token refreshed
halfway is the one used next.

The application's own code also runs around an addon's function: its global
middleware, its HTTP groups, what it puts on the addon by tag or on a route to
it, and its wire services factory when the addon has none. It gets the application's view, as it gets the application's services.
So do the token of a remote addon and the key an agent runs on. The view is
found through a map beside the accessors that only core can reach, because an
addon holds its wire.

Accessors a host or the application's own code put on the wire are the
application's view, and each addon is limited to its names within them. An addon with overrides reads the
store instead. Accessors an addon puts on its own wire are not passed on: the
application and other addons would read from them, and hand them what they set. A call made for another user starts
again with that user's credentials and nothing the first one set.

**What this rules out:** handing an addon a credential by having it on the
caller's wire. Declare it, or grant it in `wireAddon`.
