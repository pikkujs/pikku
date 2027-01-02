---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely': patch
'@pikku/skills': patch
---

`renamedFrom` works on a column that is part of a key, an index or a reference, and the names built from the column follow it.

An index whose default name is too long for Postgres no longer stops the next `pikku db update`, and on SQLite a table can be renamed while it loses its reference to a dropped table.
