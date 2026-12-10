---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A function's `input` schema now runs, and it is the only thing that judges the input. Before, only the generated JSON Schema was checked, so refinements, coercions and nested defaults were skipped.

For a function with a Zod `input`, Pikku no longer fills defaults, coerces text or checks the JSON Schema itself. The schema does all of it, the same way for every function call (HTTP, CLI, queues, RPC). A channel's opening data is not a function input and keeps its JSON Schema check. Functions typed with plain TypeScript keep the old path.

This can change behaviour:

- Input the schema refuses is rejected with a 422, naming the rule (`required`, `type`, `minimum`, `minLength`, `format`, `enum`, ...).
- `.default(() => ...)` runs on every call, at any depth, instead of once at build time.
- The function and its permissions receive the parsed value, and refinements see the defaulted data. Async refinements run before permissions are checked.
- Text from a query string or argv is no longer turned into numbers, dates or arrays for you. Use `z.coerce.number()` and `z.coerce.date()`. A comma-separated list is no longer split for you, and `z.preprocess` is not available (it is a transform, PKU491). Take a string and split it in the function. `z.coerce.boolean()` reads `"false"` as `true`.
- An object schema decides what happens to keys it does not declare. `z.object` drops them, where the JSON Schema check used to refuse them with a 422. Use `z.strictObject` to refuse them, or set `"strictObjects": true` in `pikku.config.json`: the build then fails (PKU494) for any function input that holds an object that is not `z.strictObject`, and `pikku strict-objects --write` rewrites `z.object` in exported input schemas for you.
- An async refinement now runs before permissions, so a refinement that looks something up answers a caller who has a session but no permission.
- `z.date()` anywhere in a function's `input` is a build error (PKU493): JSON carries no `Date`, so it can only refuse the text it is sent. Use `z.coerce.date()`. A `z.date()` in an output is unchanged. Generated database schemas now use `z.coerce.date()`.

The generated JSON Schema (OpenAPI, clients) no longer requires a nested field that has a default, as it already did not for a top-level one.
