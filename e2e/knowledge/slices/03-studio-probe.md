---
type: slice
title: Verify the Studio Probe runtime
description: Drive a disposable Probe backend and check the telemetry its consumers receive
status: built
tags: telemetry, e2e
---

# Verify the Studio Probe runtime

Run from the Pikku repository with Bun and an installed Studio Probe checkout containing the runtime telemetry feature. For local runtime fixes, link the built Pikku packages into the checkout first. Make sure the linked CLI has its current `surface.json` and inspector binary.

```sh
PROBE_BROWSER=1 PIKKU_PROBE_CAPTURE=/tmp/probe.json bun run test:e2e:probe /path/to/studio-probe-app
```

The suite uses the installed CLI’s default inspector. Set `PIKKU_INSPECTOR=go` or `PIKKU_INSPECTOR=rs` to check a specific engine. The full suite needs Chromium and Playwright. Set `PROBE_CHROMIUM` to an installed executable if needed. Omit `PROBE_BROWSER` for backend checks alone. Set `PROBE_VERBOSE=1` for CLI logs. You can also supply the project path via `PIKKU_PROBE_APP`. The usual `test:e2e` target remains independent.

The runner copies source into a temporary directory, generates the project with its installed CLI, migrates and seeds a private SQLite database, then starts the backend on a loopback port. It excludes environment files and runtime state. No Studio process or model account is required.

The test host starts scheduled tasks, enables the fake bank subscription and grants a temporary test session the virtual user scopes. A loopback server implements deterministic model responses, the remote directory and outgoing deliveries, and collects OTLP protobuf exports. The real runtime executes the tools, approvals, handoffs, scores and workflow steps. The Resend addon checks unsigned and sessionless rejections and a signed delivery from the test operator. This delivery has no subscriber and must enqueue zero jobs.

The inventory comes from the current CLI's public app and addon entry points. It counts shared exports once and excludes erased types. Registration helpers and browser utilities have no independent spans. The suite verifies the effects of those helpers separately from the OTLP checks. When adding a function or worker, exercise it in the Probe scenarios or transport suite and assert its result. The registry checks metadata against completed live events and decoded exports, including identity, timing, outcome, ancestry and transport attributes.

The optional capture includes matching generated metadata, the initial snapshot and subsequent events. Supply a new file path for each run. The file is created with owner-only permissions after the checks pass. From Studio's `packages/addon-city`, run `PIKKU_PROBE_CAPTURE=/tmp/probe.json bun e2e/replay.ts` to verify City updates and Three.js movement. Studio's Playwright checks cover the actual drawer interactions and the live renderer.
