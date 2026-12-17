---
type: decision
title: A cached value that fails its schema reads as a miss
description: TypedCacheService validates on get and on set; a stored value that no longer matches reads as a miss and is left in place. It stores the schema's input side, as JSON text.
tags: core, cache
---

# A cached value that fails its schema reads as a miss

`get` on the generated `TypedCacheService` returns `undefined` when the stored
value no longer matches the schema declared with `defineCache`, and **does not
delete it**. That is the answer to "I changed the type": the old shape reads as
a miss and the next `set` overwrites it. It does not delete because, in a rolling deploy, old and new code share the
cache, and deleting would make them thrash.

`set` validates and throws: writing a bad shape is a programmer error.

The function runner traces the outermost cache service. A provider can return
a value that fails validation, so only the result the caller receives decides
`pikku.cache.hit`. When a function constructs another typed cache, the trace
wrapper moves to that instance to keep one span per operation. An exception
leaves the hit flag unset. Only a declared prefix can identify a cache in
telemetry because a raw key can contain user data.

What is stored is the schema's **input** side, not the parsed output. The stored
JSON is then always something the schema accepts again on `get`, including
transforms and `z.coerce.date()`.

`KyselyCacheService` keeps the value in a `text` column, not `json`. The schema's
`json` type becomes `jsonb` on Postgres and the driver hands back a parsed
value, so a cached JSON string could not be told from its text. Text keeps
encode and decode identical on every dialect.
