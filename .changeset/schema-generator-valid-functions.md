---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Stop rejecting or dropping valid function contracts in the schema generator. A function returning a ternary of two object literals with different keys (`cond ? { ok: true, n } : { ok: false, reason }`) no longer fails with a false PKU492: TypeScript types the missing key of each branch as `key?: undefined`, which is a property that must be absent, not a type the generator lost. A top-level output or input of `Named[]` is no longer silently left without a schema when the type is called `Name`, `In`, `Out` or `Key` (the custom-types file skipped any type naming one of those inside brackets, to hide undeclared generics; a declared type of that name now counts). An enum member (`Color.Red`) or `keyof User` used as a member type now imports its enum or type into the schema program instead of failing with PKU456. A mapped type with `as` key remapping (`` [K in keyof T as `get${Capitalize<K & string>}`]: T[K] ``) now expands, because `"id" & string` is the literal `"id"` rather than `string`. Only @pikku/inspector's custom-types fix applies to the TypeScript inspector; the rest is in the Go and Rust inspectors.
