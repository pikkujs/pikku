---
type: decision
title: After codegen, the dev server imports every function codegen registers and the process lacks
description: A file change the reloader's watcher missed left a new function listed in .pikku but never imported, answering "Function not found" until a restart; the post-codegen pass now imports it from the inspector's file map
tags: core, dev, hot-reload
---

# After codegen, the dev server imports what codegen registered and the process lacks

`pikkuDevReloader` learns of a change from its own recursive `fs.watch`. On darwin that watcher coalesces and drops
events (the hot-reload tests skip there for that reason), and under load it can fire only after the codegen pass that
the CLI's own watcher (chokidar) started has finished. Either way the new function's file was never imported: `.pikku`
listed it, `reloadGeneratedMeta` loaded its meta, and every call answered `Function not found` until the server was
restarted (DEV-246, Studio's `writtenCodeRunsAndIsKept`).

`pikku dev`'s post-codegen pass (`reloadServed` in `packages/cli/src/functions/commands/dev.ts`) now hands
`importMissing` the functions `pikku-functions.gen.ts` registers (`rpc.internalFiles`, the app side of the scenario
split, those in the meta), and the reloader imports the file of each one whose id is not registered. It does not depend
on any watcher having seen anything, so it holds in a backend process that reloads on its parent's signal too.

## Limits

- Only missing functions. A changed function whose event was lost keeps its old code until the next change: the
  process cannot tell an unchanged file from a missed change without reading every file on every pass.
- Only files under the watched source directories and the reloader's own file rules (no tests, `.d.ts`, `.gen.ts`).
