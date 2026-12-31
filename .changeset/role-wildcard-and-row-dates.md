---
'@pikku/cli': patch
'@pikku/kysely': patch
---

A role or a user can be granted a wildcard such as `collections:*`. The types offered it, but the database refused it, so an app with such a system role stopped while starting. It is stored as the scope it covers, `collections`, which grants the same.

A collection's times are typed as what the app gets. A generated client turns a time into a `Date`, while `listCollection<Table>`, `getCollection<Table>` and the writes typed it as a `string`, so `row.createdAt.slice(0, 10)` passed the type check and crashed the page. The rows now say `Date`. The response itself is unchanged. Where you treat such a field as text, use `row.createdAt.toISOString()`.
