---
type: decision
title: World dependencies are validated before activation
description: A selection is valid when every enabled system can obtain its inputs from the host or other reachable systems.
tags: [primitive, world]
---

# World dependencies are validated before activation

Hosts may provide existing state, and several systems may produce the same component. Walking every edge as a mandatory ordering would reject both seeded feedback and alternate producers. Start with the explicit inputs, then add all outputs of the next reachable systems until the set stops growing. Refuse an incomplete result. A component name is only a display label. Two independent declarations with the same label must remain distinct.

Dependency levels describe what could run. Scheduling a workflow or authorising a handler from this metadata alone would bypass the application's policy.
