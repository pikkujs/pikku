---
type: decision
title: Named service selection follows each retained function
description: Only graph, messaging and time series track named reads, and dynamic selection requires a function-level opt-out
tags: inspector, services, deployment
---

# Named service selection follows each retained function

The inspector records exported declarations separately from reads keyed by
function ID. The CLI intersects reads with `serviceAggregation.usedFunctions`
when generating a deployment. Aggregating provider names globally would let
one function pull all providers into unrelated units.

Follow declaration identity through aliases and destructuring. A local
variable named `graph` can be unrelated. Keep mandatory inbound messaging
registrations independent of outbound usage. Treat dynamic indexing and
passing the registry to an opaque helper as PKU958 unless the function
names that registry in `dynamicServices`. This keeps the cost of a runtime
choice visible where the choice is made.
