---
type: decision
title: An addon's named services are bound by its package file
description: The addon runner binds an addon's own graphs and time series to the provider, hiding the app's
tags: core, addon, services
---

# An addon's named services are bound by its package file

An app binds definitions to names inside its generated service factory. An
addon built with `pikkuAddonServices`, or with no factory, never runs that
code, so `timeSeries.health` would be undefined inside it. The generated package
file registers a binder per service, and the runner applies it.

An addon is handed the provider, never the app's registry: the app's definition
names are not in the addon's types and must not be reachable from it. A registry
keeps its provider under a shared symbol for this. The addon's registry is a
proxy whose target holds only its definitions, so enumerating it shows nothing
of the app's or the provider's, and everything else is read from the provider
with its own receiver.

The provider is the addon factory's own, else the caller's, else the app's. With
none, the slot holds a stand-in that throws on first use. Throwing while the
services are built took every function of the addon away from an app that uses
none of the named ones, and such an app is generated without a provider. A
result holding a stand-in is never cached, since a later caller may bring a
provider; what the factory built is kept so a later call only binds again.
Concurrent first calls can each run the factory, as for any addon.

A temporal graph reads `graph.temporal` when it is bound, so the graph stand-in
answers that with another stand-in instead of throwing.
