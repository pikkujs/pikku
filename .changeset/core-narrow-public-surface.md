---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/test': patch
'@pikku/schedule': patch
'@pikku/lambda': patch
'@pikku/cloudflare': patch
---

**Breaking:** `@pikku/core` has no root entry, and `./workflow/timeline`, `./workflow/types` and `./cli/command-parser` are removed. Import from `./workflow` and `./cli`, which now also export `RunTimelineEvent`, `HistoryEntry`, `ReconstructedStep`, `RunPhase`, `WorkflowRuntimeMeta` and `ParsedCommand`. `@pikku/core/state` now exports only `pikkuState`, `resetPikkuState` and the `PikkuPackageState` type; the other helpers are on `@pikku/core/internal/state`. Upgrade `@pikku/cli` with core and run `pikku all`.
