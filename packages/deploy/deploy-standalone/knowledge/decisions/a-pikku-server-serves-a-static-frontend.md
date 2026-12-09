---
type: decision
title: pikku serve and pikku dev mount a static frontend only
description: pikku serve and pikku dev mount static output only; the one renderer pikku runs in process is the standalone binary's
tags: [frontend, tanstack, static-mounts, standalone]
---

# pikku serve and pikku dev mount a static frontend only

The frontend story is one framework — **TanStack Start** — and one output shape:
static HTML, JS and CSS on disk, served through the same `StaticMount`
machinery that already serves the console. Next.js is out of scope, and so is
running any framework's server renderer inside the pikku process.

Both halves of that are deliberate for the node server and the serverless
adapters, and for the same reason. Hosting a renderer
means owning that framework's server contract: its request/response adapter, its
streaming model, its middleware ordering, its version skew. It couples a pikku
release to a frontend framework release, and it multiplies by every runtime we
support — the node server, the bun server, and every serverless adapter would
each need their own integration. A directory of files needs none of that, and
what it costs the app is per-request server rendering, which a local-first
desktop app was never going to use.

The capability is not standalone-specific. `pikku serve` and `pikku dev` mount a
frontend the same way, because a server that can serve its own UI is useful long
before anyone wraps it in Tauri — it is the difference between one origin and
two, which is also the difference between first-party cookies and a CORS
configuration. Standalone is the case that makes it *feel* like an app; it is
not the case that justifies the feature.

Dev does not use a mount at all. Vite serves the frontend and proxies `/api` to
pikku, exactly as `packages/console/vite.config.ts` already does — HMR is the
whole point of dev, and a static mount cannot offer it.

The standalone binary is the exception: see
[a standalone binary renders an ssr frontend in process](a-standalone-binary-renders-an-ssr-frontend-in-process.md).

**What this rules out:** a Next.js integration.
