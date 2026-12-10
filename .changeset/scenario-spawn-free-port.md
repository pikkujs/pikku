---
'@pikku/cli': patch
---

`pikku scenario run --spawn` no longer stops on a busy port. When the environment's port (the starter's `ci` on 4020) is taken, the spawned server takes a free one and the run points at it; a port given with `--api-url` still fails clearly. The spawned server starts the project's frontends only when the environment names an app URL, so an API-only run no longer dies because the frontend's port (7104) is in use.
