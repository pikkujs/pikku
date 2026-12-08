---
type: overview
title: collection
description: Rules about what core holds of the collection backend and how its functions are guarded, and why
---

# collection

<!-- pikku:knowledge-index -->

- [Core holds the collection declaration and nothing that runs it](core-holds-the-collection-declaration-and-nothing-that-runs-it.md) — @pikku/core/collections is a data declaration and types; queries are generated into the project
- [An addon's collection is read and written by the addon's handlers](an-addon-collection-is-read-and-written-by-the-addons-handlers.md) — The host generates the guards and no query on the addon's tables
- [A generated collection write reads its grants again](a-collection-write-reads-its-grants-again.md) — Each write and action has a permission that asks the scope service, beside its live scope
- [A collection image is checked when a record takes it](a-collection-image-is-checked-when-a-record-takes-it.md) — The stored file's size, start and end are read through ContentService; it is not decoded
- [A linked record's title comes from the relation lookup, not from the list or get output](a-linked-records-title-comes-from-the-relation-lookup.md) — A row carries the ids it references; the screen asks the relation's options function for their titles, up to 100 ids at a time
- [A refused collection write names the field, and a refused delete names what uses the record](a-refused-collection-write-names-the-field-and-a-delete-names-what-uses-the-record.md) — The 422 and 409 answers carry a payload a screen can word; the message stays for logs
- [A list filters and sorts by the type of each column, on every readable column by default](a-list-filters-and-sorts-by-the-type-of-each-column.md) — list.filter and list.sort default to every readable column except personal data and secrets, the operators come from the column's type, and a list row holds every readable column

- [Every collection has a created and an updated date, and it is not opt-in](every-collection-has-a-created-and-an-updated-date.md) — The CLI adds created-at and updated-at columns to each collection table, the generated writes stamp them, and a caller never writes them

<!-- /pikku:knowledge-index -->
