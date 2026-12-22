---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
---

Fix a workflow run that could stay `running` forever when a worker finished a queued step before the step was marked `scheduled`. Marking a step `scheduled` now only moves it from `pending`, so it no longer overwrites a step that is already running or finished.
