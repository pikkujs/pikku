---
'@pikku/cli': patch
---

`pikku validate` now errors when a package depends on `pg` (node-postgres). Pikku's services and the standalone deploy use postgres.js, so a second driver means two pools with different type parsing in one process.
