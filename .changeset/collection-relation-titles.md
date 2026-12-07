---
'@pikku/cli': patch
'@pikku/skills': patch
---

Collections: a reader can look up a linked record's title. `describeCollections` now offers a relation's `searchCollection<Collection><Field>Options` to any caller who reads both collections, not only to writers, and a column a collection reads (list, detail, title, badge or submitted) that references another of the app's collections by its primary key is a relation for reading, with the same options function even on a read-only collection. A collection that writes gets one too for a reference it reads and does not edit, so an existing app gains new exposed read-only `searchCollection…Options` functions when it regenerates. A read relation whose options name another function already has stays a plain value, so no read column fails a build.
