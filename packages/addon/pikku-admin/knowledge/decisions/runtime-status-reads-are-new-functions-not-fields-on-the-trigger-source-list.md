---
type: decision
title: Runtime status reads are new admin functions, not fields on the trigger source list
description: admin:triggerListenerStatus, admin:gatewayStatus and admin:triggerDeclarations are separate reads, the gateway one under a new admin:gateways:read scope, and a store without status answers empty while no store at all is refused
tags: admin, triggers, gateways, scopes
---

# Runtime status reads are new admin functions, not fields on the trigger source list

`trigger-source-list.function.ts` returns `TriggerSourceRow[]`, every one a
webhook registration. Listener and gateway status are added as three new
functions instead of new rows or fields on it:

- `trigger-listener-status.function.ts` returns `{ listeners: ListenerStatus[] }`
  under `admin:triggers:read`.
- `gateway-status.function.ts` returns `{ gateways: GatewayStatus[] }` under
  `admin:gateways:read`, a new scope group, because a gateway is not a trigger
  and a grant of the trigger read scope should not reveal it.
- `trigger-declarations.function.ts` returns the disabled triggers and listener
  sources the meta service reads from the generated declarations file, under
  `admin:triggers:read`.

**Why not extend the list.** A listener row has no `enabled`, `declared` or
provider `state`, so it would be a different shape under the same type, and an
existing consumer typed against `TriggerSourceRow` would mis-render it. A new
function is additive: nothing that calls the old routes changes.

**When there is nothing to read.** A store that does not implement the status
methods (one written before they existed, or a Kysely store whose migration has
not run) answers an empty list, which is true: nothing was recorded. An app
with no `triggerSourceStore` at all is refused with `NotImplementedError`, as
the list is, so a screen can tell "not configured" from "nothing running".
`trigger-declarations` returns two empty lists when the meta service has no
declarations file.

**What this rules out:** reading gateway status with the trigger scope, and a
second shape under `TriggerSourceRow`.
