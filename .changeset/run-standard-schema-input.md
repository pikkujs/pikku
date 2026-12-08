---
'@pikku/core': patch
---

A function's `input` schema now runs after the generated JSON Schema check, so refinements, coercions and nested defaults happen. Before, they were skipped.

This can change behaviour:

- Input the schema refuses, for example by a refinement, is now rejected with a 422.
- The function and its permissions receive the parsed value. A `z.date()` field accepts an ISO date-time string and arrives as a `Date`.
- Async refinements run before permissions are checked.

Also fixes a top-level `date-time` field being refused with a 422 over HTTP, because it was turned into a `Date` before the JSON Schema check.
