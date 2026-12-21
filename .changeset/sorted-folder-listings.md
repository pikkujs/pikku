---
'@pikku/cli': patch
---

The CLI reads folders in name order again. Bun lists a folder in the order the disk keeps it, so with both a `pikku.config.json` and a `pikku.config.ts` present the CLI could pick the `.ts` one and fail, and generated files could come out in a different order on another machine.
