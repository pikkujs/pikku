---
'@pikku/cli': patch
---

`renamedFrom` on a table now also renames its NOT NULL constraints, which Postgres 18 names `<table>_<column>_not_null`. Before, the table moved but those names kept the old table's name, so the schema differed from a fresh create. The rename is written the same way whichever database generated the migration, and guarded so it does nothing on Postgres 17 and older, where a NOT NULL has no name. MySQL and SQLite are unchanged.
