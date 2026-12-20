# Cloudflare Workers

## What runs on Workers

| Wiring                                        | Cloudflare Workers                        |
| --------------------------------------------- | ----------------------------------------- |
| HTTP and RPC                                  | ✅                                        |
| Channels (through a Durable Object)           | ✅                                        |
| MCP                                           | ✅ (known deploy bug, pikkujs/pikku#2806) |
| Agents                                        | ✅                                        |
| Queues                                        | ✅                                        |
| Scheduled tasks                               | ✅                                        |
| Workflows                                     | ✅                                        |
| Webhook triggers (`wireTriggerWebhookSource`) | ✅ (an HTTP route)                        |
| `wireTriggerSource`                           | ❌ never starts                           |

`wireTriggerSource` is a long-lived subscription run by a trigger worker, and
the Cloudflare deploy has no such unit: it only connects queue consumers and
cron triggers. The `target: 'server'` container does not start a trigger
service either. So on Workers, **pick `wireTriggerWebhookSource`** when the
provider can push, and **poll from a scheduled task** (`wireScheduler`, which
calls the same target function) when it cannot. `pikku deploy plan` warns when
a source with consumers is wired for Cloudflare.

Timers are not Worker-friendly: a Worker stops after the event that woke it, so
`setTimeout` and `setInterval` never fire or hold state across requests.
`pikku validate` reports them as PKU731. Use a queue or `workflow.sleep` for a
delay and a scheduled task for an interval, or declare the function
`deploy: 'server'`, which runs in the container where timers work.

## Contents

- Worker entry
- Service setup — do not hand-roll this
- HTTP
- Scheduled tasks
- WebSocket (Durable Objects)

```bash
yarn add @pikku/cloudflare
```

## Worker entry

`@pikku/cloudflare` ships the handler factories the deploy codegen emits — use
them rather than hand-rolling an `ExportedHandler`. Each returns a
`WorkerEntrypoint` class that sets services up on every invocation (cached after
the first) and adds an RPC-callable `runRpc(name, args)`:

```typescript
import { createCloudflareHandler } from '@pikku/cloudflare'
import { createConfig, createSingletonServices } from './services.js'
import './.pikku/pikku-bootstrap.gen.js'

export default createCloudflareHandler(
  { createConfig, createSingletonServices },
  ['fetch', 'scheduled']
)
```

| Factory                                            | For                                              |
| -------------------------------------------------- | ------------------------------------------------ |
| `createCloudflareHandler(factories, handlerTypes)` | combined `fetch`/`queue`/`scheduled`             |
| `createCloudflareWorkerHandler(factories)`         | HTTP / agent / RPC / workflow-orchestrator units |
| `createCloudflareCronHandler(factories)`           | cron units                                       |
| `createCloudflareQueueHandler(factories)`          | queue-consumer and workflow-step units           |
| `createCloudflareMCPHandler(factories)`            | MCP units (same HTTP transport)                  |
| `createCloudflareWebSocketHandler(factories)`      | channel units, delegating to the DO              |

`factories` is `{ createConfig, createSingletonServices, createPlatformServices? }`.

## Service setup — do not hand-roll this

Cloudflare passes env bindings per-request, so services are built from `env`
rather than at module load. `setupServices(env, factories)` is exported from
`@pikku/cloudflare` and is what the factories call:

```typescript
import { setupServices } from '@pikku/cloudflare'

const services = await setupServices(env, {
  createConfig,
  createSingletonServices,
})
```

Beyond building `LocalVariablesService` / `LocalSecretService` and caching the
result, it calls `setSingletonServices()` — and the core runners (`fetchData`,
`runQueueJob`, `runScheduled`) resolve services through that global slot, _not_
through the value you were returned. A setup function that only returns the
services leaves every request throwing "Singleton services not initialized" as a
CF `1101`. It also stashes the env via `setCloudflareEnv`, which
`getCloudflareEnv()` reads for bindings.

## HTTP

`runFetch(request, websocketHibernationServer?, options?)`:

- A `GET` with `Upgrade: websocket` is routed to the hibernation server. Without
  one passed in it answers **426**, so a channel worker that forgets the second
  argument fails every upgrade while plain HTTP keeps working.
- `CF-Ray` does not set the traceId: it is not a W3C trace id. Core starts a new
  trace, or continues a verified mesh caller's.
- `options.exposeErrors` defaults to **`false`** — error detail is withheld from
  responses unless you opt in.

## Scheduled tasks

`runScheduled(controller)` matches registered tasks against `controller.cron`
and **returns after the first match**. Two tasks sharing one cron expression
means only one of them ever runs — give each its own expression, or invoke
`runScheduledTask({ name })` per task yourself.

## WebSocket (Durable Objects)

The ready-made DO class is exported; re-export it under the binding name and
point the worker at it:

```typescript
export { PikkuWebSocketHibernationServer as WebSocketHibernationServer } from '@pikku/cloudflare'
export default createCloudflareWebSocketHandler({
  createConfig,
  createSingletonServices,
})
```

Subclass `CloudflareWebSocketHibernationServer` only when you need something
`getParams()` cannot express — it is abstract with one method returning
`{ singletonServices, createWireServices? }`. The channel store
(`CloudflareWebsocketStore` over the DO's own storage), the event hub and the
channel handler factory are all built by the base class; do not supply them.

The router looks up the DO through the **`WEBSOCKET_HIBERNATION_SERVER`**
binding and answers `503` naming it if the binding is missing, so declare it in
`wrangler.toml` under exactly that name.

A throw during `onConnect` closes the socket with `1008` and answers `403
Forbidden` with a deliberately generic body — an auth denial and a genuine fault
look identical to the client. The real reason is on the logger, so read the
worker logs rather than the status code.
