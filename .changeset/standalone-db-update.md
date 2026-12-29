---
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
'@pikku/kysely': patch
---

A standalone build answers `db update`: it carries what the project declares and brings the database it opens to that version in one transaction, with no migration files. A change that loses data is refused unless `--allow-destructive` is given. The planner behind `pikku db generate` and `pikku db update` moved to `@pikku/kysely/update`.
