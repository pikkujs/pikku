---
'@pikku/deploy-standalone': patch
---

A standalone binary is now built with `process.env.NODE_ENV` set to `production`. `bun build` had fixed it as `development` whatever the binary was run with, so an unexpected error reached the client with its message and stack.
