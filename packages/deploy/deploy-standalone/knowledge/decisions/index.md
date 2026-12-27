---
type: overview
title: Decisions
description: What "a standalone unit with a UI" does and does not mean, and what a double-clickable build of it is
---

# Decisions

<!-- pikku:knowledge-index -->
- [A native biometric prompt is not access control, and the next-steps output says so](a-biometric-prompt-is-not-access-control.md) — The biometric native API entry carries a caveat that a biometric check in front of a server-served screen is decoration, and the next-steps output prints it
- [A built entry listens where the app says](a-built-entry-listens-where-the-app-says.md) — HOST, then the hostname createConfig returns, then 0.0.0.0, in the standalone, server and container entries
- [A native shell grants its IPC permissions only to the origin its mode names](a-native-shell-grants-ipc-only-to-the-origin-its-mode-names.md) — nativeGrantUrl returns no grant for a bundled UI, the named origin for a remote url, and every loopback port for a sidecar, and the capability file is written from that value
- [pikku serve and pikku dev mount a static frontend only](a-pikku-server-serves-a-static-frontend.md) — pikku serve and pikku dev mount static output only; the one renderer pikku runs in process is the standalone binary's
- [A remote desktop shell bundles nothing](a-remote-desktop-shell-bundles-nothing.md) — Superseded — --desktop-url produced a window onto an already-deployed server — no sidecar, no binary, no bun requirement — with the window declared in tauri.conf.json rather than opened from Rust
- [A standalone artifact's command line has no way to invoke an RPC](a-standalone-artifact-has-no-command-to-invoke-an-rpc.md) — The bundle answers serve, version, help, db migrate, db status and backup, and an in-process RPC invoke is left out because it would skip auth, sessions and middleware
- [A standalone binary exports telemetry only when its environment asks](a-standalone-binary-exports-telemetry-from-its-environment.md) — The generated entry builds runtime telemetry from PIKKU_OTLP_* and passes the tracer to the logger, the database and the services
- [A standalone binary renders an ssr frontend in process](a-standalone-binary-renders-an-ssr-frontend-in-process.md) — One process serves the backend and passes everything unclaimed to the frontend's fetch(request); no second server is run
- [Deploy consumes a built frontend, it does not build one](deploy-consumes-a-built-frontend.md) — pikku reads an already-built client directory named by a frontends entry; running the frontend's build command is the project's job
- [Desktop builds are unsigned and never update themselves](desktop-builds-are-unsigned-and-never-update-themselves.md) — Code signing, notarization and auto-update are deliberately absent from the first version of the Tauri shell — a known limitation, not an oversight
- [Standalone assets are embedded in the bun binary](standalone-assets-are-embedded-in-the-bun-binary.md) — A generated manifest of `with { type: 'file' }` imports puts the frontend inside the compiled binary; the imports must be static literals, which fixes the build order
- [Local content keys belong to a deployment](standalone-content-signing.md) — A runtime secret lets private links survive a release swap while keeping separate stages independent
- [The desktop shell runs the server as a sidecar, not embedded](the-desktop-shell-runs-the-server-as-a-sidecar.md) — Tauri spawns the compiled pikku binary and points the webview at its HTTP origin, so cookies, CORS and OAuth behave exactly as they do in a browser
- [The native project generator lives here, behind `./native`](the-native-generator-lives-here-behind-native.md) — Tauri project generation, sync and check stay in @pikku/deploy-standalone and are exported from its `./native` subpath; the CLI's `pikku app native` commands only read config and call it
- [The sidecar reports its port; the shell never picks one](the-sidecar-reports-its-port-the-shell-never-picks-one.md) — The server binds :0 and prints the port it got on the ready line; Rust blocks on that line rather than choosing a free port and passing it down
<!-- /pikku:knowledge-index -->
