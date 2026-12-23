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

## Per-call state

Middleware and the function can reuse the same five callbacks because they
refer to the same session service. Their snapshots differ. Middleware can
establish a session, and the function freezes its initial view after that.
A later login or logout still changes what the live callbacks read.

Only the invocation owns its merged service object. A wire factory can return
a singleton or a connection's services. Installing trace wrappers, the secret
guard or lazy analytics on either source could expose another call's state.
Channel middleware depends on the presence of a channel, including on an HTTP
stream. A call without one must leave the channel middleware cache untouched.

## Validation

A custom validator can write nested defaults. AJV does this even when the
request arrived as clean JSON. A validator must explicitly promise to leave
the input untouched before core can share it. The CFWorker implementation
makes that promise for its own validation method. An override may behave
differently.

Check own data properties without evaluating getters. A getter could return
a different value on its second read. Accessors, extra array properties,
undefined values and unusual prototypes take the original normalization
path. This preserves the distinction between an omitted object field and an
undefined array element, and keeps Date instances intact.
