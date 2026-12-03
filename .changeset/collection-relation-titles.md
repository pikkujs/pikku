---
'@pikku/cli': patch
'@pikku/skills': patch
---

Collections: a reader can look up a linked record's title. `describeCollections` now offers a relation's `searchCollection<Collection><Field>Options` to any caller who reads both collections, not only to writers, and a column a collection reads (list or detail) that references another of the app's collections by its primary key is a relation for reading, with the same options function even on a read-only collection.
