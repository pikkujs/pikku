---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/skills': patch
---

The CLI runs on Bun 1.5 or later only. Started on Node it re-runs itself on Bun, and says how to install Bun when there is none. `tsx`, `@jridgewell/trace-mapping`, `@pikku/node-http-server` and the optional `@pikku/ws` and `ws` peers are gone from its dependencies. A project that ran the CLI on Node without setting `deploy.bundler` is now bundled with Bun; set it to `"esbuild"` to keep esbuild. The Pikku libraries still run on Node.
