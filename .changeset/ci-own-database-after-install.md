---
'@pikku/cli': patch
---

`pikku ci -p` applies a migration marked `-- pikku:destructive` to the worktree's own SQLite file or embedded database, also when the project's `createConfig` imports a package. `pikku ci` used to judge the database before anything was installed, so such a project was always refused. `pikku db migrate --allowDestructiveInside=<dir>` now judges the database it opens itself, so a database outside the worktree and a Postgres server are still refused.
