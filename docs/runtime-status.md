# Runtime status: what a trigger listener and a messaging integration last did

A tool that lists an app's triggers and messaging (the Studio Triggers and Chat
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
to create the two new tables (`pikku_listener_status`, `pikku_messaging_status`).
Until then the store keeps working for webhook sources and records no status.

## Reading it: three admin functions

All three are exposed by the admin addon and take no input.

| Function                      | Scope                 | Returns                                                     |
| ----------------------------- | --------------------- | ----------------------------------------------------------- |
| `admin:triggerListenerStatus` | `admin:triggers:read` | `{ listeners: ListenerStatus[] }`                           |
| `admin:messagingStatus`         | `admin:messaging:read` | `{ messaging: MessagingStatus[] }`                             |
| `admin:triggerDeclarations`   | `admin:triggers:read` | `{ disabledTriggers: string[], listenerSources: string[] }` |

```ts
type ListenerStatus = {
  name: string
  state: 'running' | 'stopped' | 'failed'
  startedAt: string | null
  lastFiredAt: string | null
  error: { at: string; message: string } | null
}

type MessagingStatus = {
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
- `lastFiredAt` moves each time the source calls `trigger.invoke`. A firing also
  restates `running` and `startedAt`, so a start the store missed (it was down,
  or not migrated yet) is put right by the next firing.
- A process that is killed writes nothing, so its listeners stay `running` until
  something starts or stops them. `running` with an old `lastFiredAt` is not
  proof the process is alive.
- A messaging registration's `verifiedAt` is the last time its adapter's `verifyWebhook`
  accepted a request: a handshake that succeeded (GET challenge or a POST one),
  or any POST it let through without throwing. An adapter that checks the
  signature inside `verifyWebhook` and throws on a bad one (Slack does) therefore
  keeps `verifiedAt` fresh with ordinary signed traffic, not only when the
  Request URL is reconfigured. An adapter whose `verifyWebhook` checks nothing
  on a POST also moves it, so there it only means "the adapter did not refuse".
- `lastMessageAt` moves when a parsed message went through the handler without a
  401 or 403. That includes one the handler failed on, and one the registration's
  middleware answered itself or failed on with another error, so it means
  "received", not "handled". A screen must not read it as "healthy".
- `rejected` is the last request refused: `verifyWebhook` throwing (a bad or
  missing signature), a failed GET handshake, or a 401 or 403 from the registration's
  middleware, the function gate or the handler body. The reason is the error's
  message, cut to 200 characters. Messages thrown by user middleware are stored
  as written and are visible to anyone holding `admin:messaging:read`, so keep
  secrets out of them. A GET with no query parameters is an uptime probe, not a
  handshake attempt, and is never recorded.

`lastFiredAt`, `lastMessageAt`, `verifiedAt` and `rejected` are written at most
once every 30 seconds per source or messaging registration: the first goes out at once, and
later ones inside the window are folded into one write at its end carrying the
newest value (for `rejected`, the newest reason). So they can be up to 30
seconds stale, a busy source costs two writes a window, and a flood of forged
requests costs the same, not one write each. A start, stop or failure is written
at once.

Each source or messaging registration has at most one write out at a time, so its writes land
in order (unless one was given up on and lands late), and what waits behind it is one merged patch, not a queue. A write
that fails, or has no answer after 10 seconds, is warned about once and its
values go out again with the next window. A failing store never reaches the
trigger or the request. On shutdown `stop()` waits at most 2 seconds for
outstanding writes, then warns once and carries on.

When a rolling restart overlaps, the newest start owns the row: a `state` from a
process that started earlier is ignored, so the old one stopping does not mark
the new one `stopped`. This compares `startedAt` between processes, so it relies
on their clocks agreeing. A listener that fails to start has no `startedAt` and
is always written, and an older process firing or stopping afterwards does not
replace that failure; the next start does.

With `KyselyTriggerSourceStore`, `lastFiredAt`, `lastMessageAt` and `verifiedAt`
only move forward: a held older time from another instance cannot overwrite a
newer one. The columns are `timestamptz` on Postgres; MySQL keeps whole seconds.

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
