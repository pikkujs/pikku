# Runtime status: what a trigger listener and a gateway last did

A tool that lists an app's triggers and gateways (the Studio Triggers and Chat
screens, for one) needs facts the wirings do not hold: is this listener running,
when did it last fire, did it throw, did the platform's handshake ever succeed,
was the last request refused. Pikku records them when the app has a
`triggerSourceStore`, and says nothing otherwise.

## What an app declares

Nothing new. An app that already wires a `triggerSourceStore` (the in-memory one
`pikku dev` uses, or `KyselyTriggerSourceStore`) gets the records:

```ts
const triggerSourceStore = new KyselyTriggerSourceStore(kysely)
```

An app with no store runs exactly as before. A store written before this
existed, one that does not implement the four status methods, is also left
alone: nothing is recorded and nothing fails.

With `KyselyTriggerSourceStore`, run `pikku db generate` and `pikku db migrate`
to create the two new tables (`pikku_listener_status`, `pikku_gateway_status`).
Until then the store keeps working for webhook sources and records no status.

## Reading it: three admin functions

All three are exposed by the admin addon and take no input.

| Function                      | Scope                 | Returns                                                     |
| ----------------------------- | --------------------- | ----------------------------------------------------------- |
| `admin:triggerListenerStatus` | `admin:triggers:read` | `{ listeners: ListenerStatus[] }`                           |
| `admin:gatewayStatus`         | `admin:gateways:read` | `{ gateways: GatewayStatus[] }`                             |
| `admin:triggerDeclarations`   | `admin:triggers:read` | `{ disabledTriggers: string[], listenerSources: string[] }` |

```ts
type ListenerStatus = {
  name: string
  state: 'running' | 'stopped' | 'failed'
  startedAt: string | null
  lastFiredAt: string | null
  error: { at: string; message: string } | null
}

type GatewayStatus = {
  name: string
  verifiedAt: string | null
  lastMessageAt: string | null
  rejected: { at: string; reason: string } | null
}
```

`admin:triggerSourceList` is unchanged: it still lists webhook sources only.

## What is recorded, and when

- A listener source (`wireTriggerSource`) is `running` once its function has
  returned its teardown, and `startedAt` is that moment. If the function throws
  while starting it is `failed` with the message. On `stop()` it becomes
  `stopped`; a teardown that throws makes it `failed` instead.
- `lastFiredAt` moves each time the source calls `trigger.invoke`.
- A gateway's `verifiedAt` is the last time its adapter's `verifyWebhook`
  accepted a request: a handshake that succeeded (GET challenge or a POST one),
  or any POST it let through without throwing. An adapter that checks the
  signature inside `verifyWebhook` and throws on a bad one (Slack does) therefore
  keeps `verifiedAt` fresh with ordinary signed traffic, not only when the
  Request URL is reconfigured. An adapter whose `verifyWebhook` checks nothing
  on a POST also moves it, so there it only means "the adapter did not refuse".
- `lastMessageAt` moves when a message reached the gateway's handler (it got
  past the gateway's middleware and the function gate). It means "reached the
  handler", not "handled": a handler that then failed still moves it, and there
  is no handler-failure signal. A screen must not read it as "healthy".
- `rejected` is the last request refused: `verifyWebhook` throwing (a bad or
  missing signature), a failed GET handshake, or a 401 or 403 from the gateway's
  middleware, the function gate or the handler body. The reason is the error's
  message, cut to 200 characters. Messages thrown by user middleware are stored
  as written and are visible to anyone holding `admin:gateways:read`, so keep
  secrets out of them. A GET with no query parameters is an uptime probe, not a
  handshake attempt, and is never recorded.

`lastFiredAt`, `lastMessageAt`, `verifiedAt` and `rejected` are written at most
once every 30 seconds per source or gateway: the first goes out at once, and
later ones inside the window are folded into one write at its end carrying the
newest value (for `rejected`, the newest reason). So they can be up to 30
seconds stale, a busy source costs two writes a window, and a flood of forged
requests costs the same, not one write each. Writes in flight are capped at
100; past that a write is dropped and warned about once. A failing store is
warned about once and never reaches the trigger or the request. On shutdown
`stop()` waits at most 2 seconds for outstanding writes, then warns once and
carries on.

With `KyselyTriggerSourceStore`, `lastFiredAt`, `lastMessageAt` and `verifiedAt`
only move forward: a held older time from another instance cannot overwrite a
newer one. `state` is not ordered the same way: two writes for one listener
that overlap in flight can commit out of order on a pooled connection, so a
`stopped` can briefly be overtaken by a `running`; the next start or stop
corrects it. Timestamps follow the existing `pikku_trigger_source.updated_at`
convention: Postgres `timestamp` without time zone (read back in the reader's
local zone, so keep app processes in one zone or UTC) and MySQL whole seconds.

If the status tables are missing, or checking for them fails, the Kysely store
warns once and keeps status off, then looks again after 30 seconds (doubling to
at most 10 minutes) on a later status call, so an app that migrates while
running starts recording without a restart.

## Disabled triggers and listener sources in the meta

`pikku all` writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json`:

```json
{
  "disabledTriggers": ["paused"],
  "listenerSources": ["inline-ticker", "ticker"]
}
```

It is a verbose file, like the other `-verbose` ones, and `pikku dist` copies
everything under the output directory except tsc-emitted files, so it ships; it
holds names only. The runtime meta (`pikku-trigger-wirings-meta`,
`pikku-trigger-sources-meta`) is unchanged. A
trigger declared `disabled` is in `disabledTriggers` and nowhere else; a
`wireTriggerSource` is in `listenerSources` even when its function is not a
named one, which is why the runtime has no meta for it and never starts it.
`LocalMetaService.getTriggerDeclarationsMeta()` reads it back, empty when the
app has no such file.

Two limits when joining the status rows with this file: a listener source from
an add-on package gets status rows but is not in the app's declarations file, so
a screen will see rows with no matching declaration; and a filtered or
`--backend` build still lists every disabled trigger and listener source, since
the declarations are written before filtering.
