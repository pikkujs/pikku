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
- A gateway's `verifiedAt` moves when its platform's `verifyWebhook` handshake
  succeeds, on the GET challenge or a POST one.
- `lastMessageAt` moves when a message got past the gateway's middleware and
  the function gate, including when the handler itself then failed.
- `rejected` is the last request refused with a 401 or 403 (a bad signature in
  the gateway's middleware, a failed handshake, a denied permission), with the
  error's message as the reason.

`lastFiredAt` and `lastMessageAt` are written at most once every 30 seconds per
source or gateway: the first firing goes out at once, and later ones inside the
window are folded into one write at its end carrying the newest time. So they
can be up to 30 seconds stale, and a busy source costs two writes a window, not
one per event. A failing store is warned about once and never reaches the
trigger or the request.

## Disabled triggers and listener sources in the meta

`pikku all` writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json`:

```json
{
  "disabledTriggers": ["paused"],
  "listenerSources": ["inline-ticker", "ticker"]
}
```

It is a verbose-only file: a build does not ship it, and the runtime meta
(`pikku-trigger-wirings-meta`, `pikku-trigger-sources-meta`) is unchanged. A
trigger declared `disabled` is in `disabledTriggers` and nowhere else; a
`wireTriggerSource` is in `listenerSources` even when its function is not a
named one, which is why the runtime has no meta for it and never starts it.
`LocalMetaService.getTriggerDeclarationsMeta()` reads it back, empty when the
app has no such file.
