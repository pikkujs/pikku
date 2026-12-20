# @pikku/deploy-cloudflare

Cloudflare deploy adapter for Pikku. A typed wrapper around the Cloudflare REST
API for managing Workers, Queues, D1, R2, secrets and cron triggers, plus
`wrangler.toml` generation.

Build-time only — it never runs inside the Worker. The runtime counterpart is
`@pikku/cloudflare`.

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

## Install

```bash
npm install -D @pikku/deploy-cloudflare
```

## Usage

```bash
npx pikku deploy --provider cloudflare
```

## Docs

https://pikku.dev/docs
