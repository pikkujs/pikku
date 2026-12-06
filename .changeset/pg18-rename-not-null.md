---
'@pikku/cli': patch
---

`renamedFrom` on a table now also renames its NOT NULL constraints on Postgres 18, which names them `<table>_<column>_not_null` in `pg_constraint`. Before, the table moved but those names kept the old table's name, so the schema differed from a fresh create. Older Postgres, MySQL and SQLite are unchanged.
