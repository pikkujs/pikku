---
'@pikku/cli': patch
'@pikku/harness': patch
---

The planning rules and the plan reviewer no longer push a clone's application forms out of the database. "No table without a seed" is about the original site's own content (events, rates, testimonials); a table for what visitors send, with its owner-only collections, and the owner and sign-in data are planned as tables, and visitor answers are never stored as files or in storage buckets instead.

The website intake (the reference, the capture check, the plan's evidence and shape gates, and the plan review question) now lives in `@pikku/harness` at `@pikku/harness/intakes/website`. The changes CLI no longer knows about websites and no longer checks a clone's plan when it is filed: the intake harness gates do. `planStructureGate` stays with the changes CLI and is exported from `@pikku/cli/addon-support/changes`; `--checked` is still accepted and does nothing.
