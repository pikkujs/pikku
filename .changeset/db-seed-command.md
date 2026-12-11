---
'@pikku/cli': patch
---

`pikku db seed` applies `db/<engine>-dev-seed.sql` to the current database. It only seeds an empty database (the migration tracking table does not count) and refuses in production.
