---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A function's `input` schema now runs after the generated JSON Schema check, so refinements, coercions and nested defaults happen. Before, they were skipped.

This can change behaviour:

- Input the schema refuses, for example by a refinement, is now rejected with a 422.
- The function and its permissions receive the parsed value. A `z.date()` field accepts an ISO date-time string and arrives as a `Date`.
- Async refinements run before permissions are checked.

Also fixes a top-level `date-time` field being refused with a 422 over HTTP, because it was turned into a `Date` before the JSON Schema check.

The generated JSON Schema no longer requires a nested field that has a default, as it already did not for a top-level one.
