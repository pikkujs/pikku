---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A function's `input` schema now runs after the generated JSON Schema check, so refinements, coercions and nested defaults happen. Before, they were skipped.

This can change behaviour:

- Input the schema refuses, for example by a refinement, is now rejected with a 422.
- The function and its permissions receive the parsed value. A schema decides how a date is read: use `z.coerce.date()` to take an ISO string, since `z.date()` wants a real `Date`.
- Async refinements run before permissions are checked.

The generated JSON Schema no longer requires a nested field that has a default, as it already did not for a top-level one.
