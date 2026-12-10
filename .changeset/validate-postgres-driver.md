---
'@pikku/cli': patch
---

`pikku validate` now errors when a package depends on `pg` (node-postgres). Pikku's services and the standalone deploy use postgres.js, so a project should use one Postgres driver.
