---
type: decision
title: A linked record's title comes from the relation lookup, not from the list or get output
description: A row carries the ids it references; the screen asks the relation's options function for their titles, up to 100 ids at a time
tags: [collections, relations]
---

# A linked record's title comes from the relation lookup, not from the list or get output

A collection row carries the id a reference column stores, never the title of
the record it points at. A screen that wants the title asks
`searchCollection<Collection><Field>Options` with `{ ids }` (up to 100 at a
time) and gets `{ rows: [{ id, label }] }`, the label being the target's
declared `title`. The lookup is guarded by the read of both collections and
both collections' read checks, so a title is shown only to a caller who may
read the target.

That lookup exists for every relation a collection shows, not only the ones it
edits. A column the collection reads (list, detail, title, badge or submitted) that
references the primary key of another of the app's own collections is a
relation for reading: it gets the same options function whatever the
collection's write operations, and `describeCollections` offers that function to
any caller who reads the target, writer or not. A reference to a table that is
no collection, to a column other than the primary key, or to an addon's
collection stays a plain value; only `edit` fields refuse those. A read
relation whose options function would take a name another function already has
also stays a plain value (an edited relation's name always wins), so a column
that is only read never fails a build.

Rejected: joining the title into the list and get outputs. Every existing
output schema would change shape, a title would need its own guard inside each
row (the target's read is not the collection's), and the batch lookup already
answers a whole page of ids in one call.
