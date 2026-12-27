---
name: pikku-deploy
description: >-
  Run a Pikku application with pikku dev or pikku serve, build a standalone binary, configure host services and check provider behaviour. Find a recipe for explicit Express, Fastify or other server integrations.
installGroups: [core]
---

# Pikku Deployment

## Agent Operating Procedure

Use this skill as an execution checklist, not reference material.

1. Discover before editing. Run the relevant `pikku meta ... --json` command and inspect only the focused output you need.
2. Identify the source files that own the behavior. Do not start by reading generated output, `.pikku`, `node_modules`, vendored packages, or broad build artifacts.
3. Make the smallest source change that satisfies the task. Keep generated files generated, and avoid hand-editing SDKs, schema output, or typegen.
4. Validate with the narrowest relevant command first, then run `pikku all` when functions, wirings, schemas, or generated clients may have changed.
5. If validation fails, fix the source cause and rerun validation. Do not paper over generated errors by editing generated files.

Signatures and option keys come from `pikku doc` — run `pikku doc --ai` for the
installed surface. This skill is the part the compiler cannot tell you: which
runtime to pick, and what each one does differently once you have.

## Run the application

Use the project's Pikku CLI. Check the package scripts and follow a working sibling app.

| Goal                              | Command                                                  |
| --------------------------------- | -------------------------------------------------------- |
| Local development                 | `pikku dev`                                              |
| Serve the generated application   | `pikku serve`                                            |
| Build a self-contained executable | `pikku deploy apply --provider standalone --runtime bun` |

Standalone builds and `pikku binary` use Bun AOT by default. Build with Bun 1.5+
on the target platform. For cross-compilation or an app that requires JIT, set
`PIKKU_COMPILE_AOT=0` explicitly at build time. An AOT error fails the build.

Pikku loads the generated wiring, builds services, starts the scheduler and owns server shutdown.
Keep application construction in `pikkuServices` and application hooks in `pikkuServerLifecycle`.
A host can supply `pikkuPlatformServices` through `--platform-services` for dev and serve,
or `--platformServices` for the standalone build. See `pikku-services`.
Smoke-test the requested command or packaged binary and check a real route and any scheduled work.

## When the user explicitly wants to own the server

Start from the matching [Pikku recipe](https://github.com/pikkujs/pikku/tree/main/recipes)
at the project's version. A request for HTTP, Bun, WebSockets or a standalone executable
alone uses the managed path above.

| Requested integration                        | Recipe under `recipes/`                        |
| -------------------------------------------- | ---------------------------------------------- |
| Dedicated Express or Fastify server          | `express` or `fastify`                         |
| Mount in an existing Express or Fastify app  | `express-middleware` or `fastify-plugin`       |
| Direct Bun, uWebSockets.js or ws integration | `bun`, `uws` or `ws`                           |
| Next.js                                      | `nextjs`                                       |
| AWS Lambda                                   | `aws-lambda` or `aws-lambda-websocket`         |
| Cloudflare                                   | `cloudflare-workers` or `cloudflare-websocket` |

## Provider behaviour

**Per-invocation runtimes cannot run everything.** On serverless targets a
`wireTriggerSource` never starts (no trigger worker exists there, and the
`target: 'server'` container does not start one); use `wireTriggerWebhookSource`
or poll from a scheduled task. `setTimeout` and `setInterval` do not outlive the
invocation either, and `pikku validate` fails on them (PKU731, `lint.timers`) unless the function is `deploy: 'server'`.
The full table is at the top of the provider reference (`references/cloudflare.md`).

Then read the reference for the one you picked: `references/express.md`,
`references/fastify.md`, `references/uws.md`, `references/ws.md`,
`references/nextjs.md`, `references/lambda.md`, `references/cloudflare.md`,
`references/azure.md`.

## Standalone local content

For a standalone build using the built-in content store, provision `PIKKU_CONTENT_SIGNING_KEY` at runtime through the platform secret service or, when absent, the environment. Generate 32 random bytes once per stage and encode them as base64. Keep the key stable across restarts and replicas. Builds, migrations and hosts supplying their own content service need no local signing key. Keep the asset route distinct from the frontend's static prefix.

## What differs, and where it bites

### `RunHTTPWiringOptions` is not accepted everywhere

`maxBodySize`, `respondWith404`, `coerceDataFromSchema` and `bubbleErrors` reach
the request only on the runtimes that thread them through.

| Runtime    | Accepts options                                       | Where an oversized body is actually stopped           |
| ---------- | ----------------------------------------------------- | ----------------------------------------------------- |
| Express    | `init(httpOptions)`                                   | The `express.json` parser limit, fed by `maxBodySize` |
| Fastify    | `init(httpOptions)`                                   | Fastify's own `bodyLimit`, set from `maxBodySize`     |
| uWS        | HTTP handler only                                     | The handler counts bytes itself and answers `413`     |
| ws         | Yes, on the handler                                   | `maxPayload` on the `WebSocketServer`                 |
| Next.js    | Only via your own `PikkuNextJS` handler               | Next's own limits                                     |
| Lambda     | **No**                                                | API Gateway's payload limit                           |
| Cloudflare | Partially — `runFetch(request, hibernation, options)` | The platform's limit                                  |
| Azure      | **No**                                                | Azure's request limits                                |

On Fastify, leaving `maxBodySize` unset keeps Fastify's stricter 1MB default
rather than loosening it to Pikku's 10MB fallback. On uWS the chunks are dropped
rather than concatenated, so an oversized request never accumulates in memory.

### Scheduled tasks run differently on all three serverless runtimes

Same `wireScheduler` declaration, three behaviours. This is the one most likely
to produce a silent production bug.

- **Cloudflare** matches `controller.cron` and **returns after the first match**.
  Two tasks sharing a cron expression means only one ever runs.
- **Lambda** runs **every** task in the bundle, ignores the event, and logs
  rather than rethrows a failure — one bad task cannot stop the others.
- **Azure** runs **every** task in the bundle, ignores both the timer argument
  and each task's own cron, and does **not** catch per-task failures — the first
  throw aborts the rest.

Where a runtime runs everything in the bundle, the deployment unit is what
decides which tasks fire, not the schedule you wrote. Reach for
`runScheduledTask({ name })` when one deployment genuinely bundles several tasks
that must fire separately.

### CORS and health checks are not uniform

- **Express** registers its health check before middleware, so it bypasses middleware auth.
- **Fastify** uses `@fastify/cors`. Its `enableCors` throws `Method not implemented.`.
- **uWS** registers it in `init()` and has **no** `enableCors`, no static assets
  and no `content` support at all.
- Serverless runtimes have neither; the platform in front of them owns both.
  On Lambda, only `runFetchV2` echoes the request `Origin`, so v1 preflights
  fail in the browser unless API Gateway or CloudFront adds the header.

### Channels need a shared store off a single process

A long-running server can hold channel state in memory. Every per-invocation
runtime cannot: `$connect` and `$default` are separate invocations, so
`channelStore` must be a real shared store (`PgChannelStore` and friends).
Cloudflare instead keeps state in a Durable Object, and **Azure has no channel
support** — `createAzureWebSocketHandler` is a stub that answers `501`.

## What NOT to do

- Do not hand-roll Cloudflare's `setupServices`. It calls
  `setSingletonServices()`, and the core runners resolve through that global
  slot rather than the value you were returned — a setup that only returns
  services leaves every request throwing "Singleton services not initialized" as
  a CF `1101`.
- Do not discard what a Lambda WebSocket handler returns.
  `connectWebsocket` returns a complete `APIGatewayProxyResult`; answering a
  hardcoded `200` instead accepts every connection, including the ones your
  channel's auth rejected.
- Do not bind a `WebSocketServer` to the HTTP server on `ws` or uWS.
  `noServer: true` is required, not stylistic — the handler performs the upgrade
  itself so middleware and auth run against the upgrade request first.
- Do not assume a runtime rethrows. Express, Azure and Lambda's `runFetch` each
  swallow or flatten errors differently; the reference for your runtime says
  which.
