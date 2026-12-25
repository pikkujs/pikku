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
file registers a `bindNamedServices` hook, and the runner applies it after the
addon's own factory, or over the app's services when there is none. The addon's
provider wins over the app's if it builds one.

Named graphs have the same gap in addons and emit no hook yet.
