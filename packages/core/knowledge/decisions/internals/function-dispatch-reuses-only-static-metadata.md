---
type: decision
title: Function dispatch reuses only static metadata
description: A warm function must still see changes to its permissions, services, session, addon instance and trace.
---

# Function dispatch reuses only static metadata

The inspector can tell the runner that a function uses only singleton services.
It cannot tell the runner which service factory an addon instance will use
tomorrow, or whether the host will register a global permission after a function
first runs. An empty permission list in generated metadata can never authorize
a request. The runner consults the live gates on every invocation.

Keep reusable decisions with the generated metadata object. Functions with
the same name in different packages can have different requirements. Reload
can also replace a schema independently of the function that names it. The
schema owns its list of defaulted and coercible fields, and registering it
again invalidates that list. Each invocation still clones its own defaults,
applies transport-specific coercion and runs the current validator.

A span can reuse the function ID, version and package. Its actual RPC target,
namespace, wire, parent and sampling decision belong to one invocation.
