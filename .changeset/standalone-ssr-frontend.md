---
'@pikku/bun-server': patch
'@pikku/skills': patch
---

Allow slow server-rendered pages to finish. The Bun server uses `frontendIdleTimeout` while rendering and restores the usual timeout afterwards. The default is the configured `idleTimeout` or 120 seconds.
