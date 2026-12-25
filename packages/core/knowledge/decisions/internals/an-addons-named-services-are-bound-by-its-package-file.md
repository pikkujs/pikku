---
type: decision
title: An addon's named services are bound by its package file
description: The addon runner calls a generated hook over the addon services; only time series emits one so far
tags: core, addon, services
---

# An addon's named services are bound by its package file

An app binds definitions to names inside its generated service factory. An
addon built with `pikkuAddonServices`, or with no factory, never runs that
code, so `timeSeries.health` would be undefined inside it. The generated package
file registers a binder per service, and the runner applies it.

An addon is handed the provider, never the app's registry: the app's definition
names are not in the addon's types and must not be reachable from it. A registry
keeps its provider under a shared symbol for this. The addon's view is a proxy,
not a copy, so class fields and optional members keep their receiver.

The provider is the addon factory's own, else the caller's, else the app's. An
addon reached through another addon may be handed none, and services are cached
for the life of the process, so with no provider the runner throws what the app
throws and keeps nothing.

Named graphs have the same gap in addons and emit no binder yet.
