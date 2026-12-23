---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/kysely-mysql': patch
'@pikku/migrator-sql': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Pikku no longer runs on MySQL or MariaDB. A MySQL database is reached through `@pikku/addon-mysql`, like any other outside database; Pikku's own tables and the `pikku db` commands need Postgres or SQLite. `@pikku/kysely-mysql` is now an empty package. Removed: `@pikku/migrator-sql/mysql`, `mysqlUrl`, `db/mysql`, `db.engine: 'mysql'`, the `mysql` key in per-engine SQL and the MySQL exports of `@pikku/kysely`. A `DATABASE_URL` with a scheme Pikku does not know is now an error instead of being opened as a SQLite file. See "MySQL is an addon, not a database Pikku runs on" in docs/MIGRATION.md.
