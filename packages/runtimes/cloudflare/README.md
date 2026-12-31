# @pikku/cloudflare

Cloudflare Workers runtime for Pikku — `fetch` and `scheduled` entry points,
Queues, D1 services and hibernating WebSocket Durable Objects.

## Install

```bash
npm install @pikku/cloudflare
```

## Usage

```typescript
import { runFetch } from '@pikku/cloudflare'

import './.pikku/pikku-bootstrap.gen.js'

export default {
  fetch: (request: Request) => runFetch(request),
}
```

Pass a `CloudflareWebSocketHibernationServer` as the second argument to
`runFetch` to handle WebSocket upgrades.

Use `@pikku/deploy-cloudflare` to provision Workers, Queues, D1 and R2.

## What runs on Cloudflare Workers

| Wiring                                         | Cloudflare Workers                        |
| ---------------------------------------------- | ----------------------------------------- |
| HTTP and RPC                                   | ✅                                        |
| Channels (WebSocket, through a Durable Object) | ✅                                        |
| MCP                                            | ✅ (known deploy bug, pikkujs/pikku#2806) |
| Agents                                         | ✅                                        |
| Queues                                         | ✅ (Cloudflare Queues consumers)          |
| Scheduled tasks                                | ✅ (Cron Triggers)                        |
| Workflows                                      | ✅ (Durable Object per run)               |
| Webhook triggers (`wireTriggerWebhookSource`)  | ✅ (an HTTP route)                        |
| `wireTriggerSource`                            | ❌ not supported                          |

Like any serverless target without a long-running trigger worker, Cloudflare cannot run a `wireTriggerSource`: it is a long-lived subscription that a trigger worker process
runs. The Cloudflare deployer has no trigger-worker unit, and its post-deploy
wiring connects only queue consumers and cron triggers, so a source deployed
here never starts and its `wireTrigger` consumers never fire. The Node
container (`target: 'server'`) does not start a trigger service either. On
Workers use `wireTriggerWebhookSource` (the provider pushes to an HTTP route),
or poll from a scheduled task. `pikku deploy plan` warns when a project that
deploys to Cloudflare wires a source that has consumers.

`setTimeout` and `setInterval` are not Worker-friendly either, because a Worker
stops after the event that woke it. `pikku validate` reports them as PKU731
(`lint.timers`).

## Docs

https://pikku.dev/docs
