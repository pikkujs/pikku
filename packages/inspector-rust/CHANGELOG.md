# @pikku/inspector-rs

## 0.12.2

### Patch Changes

- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- e1951a8: A DSL workflow ending in `return await workflow.do(...)` returns that step's result again. Since workflows run from their compiled graph, the returned step compiled to a plain step and the workflow's output was `undefined`.
- 1d4cfc5: The Rust inspector now extracts pikkuWorkflowFunc bodies exactly as the Go one does: the closed whitelist (PKU641), expression trees, set, fail, waitFor and try steps, approval schemas and parallel loop arms, with the same graph.
- 1bd1a93: `pikku all` now reports PKU726, an error, when an app's `pikkuServices` builds a service behind a `CoreSingletonServices` key (`content`, `queueService`, `cache`, `workflowService`, …). That backend comes from the host's platform services module (`pikkuPlatformServices`). The factory may hand on the host's (`content: existingServices.content`), wrap the host's own service for the key (`new TypedCacheService(existingServices.cache)`), or add services of its own.

  - A fallback is flagged too: `existingServices?.queueService ?? new InMemoryQueueService()` is the app choosing a backend when the host did not.
  - `logger`, `variables`, `secrets` and `schema` are covered too: every runtime now passes them (the generated `pikkuServices` builds defaults). `config` must be the factory's own `config` parameter. Only `jwt` is exempt: its signing keys are the app's.
  - Addon factories (`pikkuAddonServices`) are not checked.

  The `pikku-service-backends` and `pikku-services` skills now show content, queue, workflow and lease backends in a platform services module.

- 8100875: A function's `input` schema now runs, and it is the only thing that judges the input. Before, only the generated JSON Schema was checked, so refinements, coercions and nested defaults were skipped.

  For a function with a Zod `input`, Pikku no longer fills defaults, coerces text or checks the JSON Schema itself. The schema does all of it, the same way for every function call (HTTP, CLI, queues, RPC). A channel's opening data is not a function input and keeps its JSON Schema check. Functions typed with plain TypeScript keep the old path.

  This can change behaviour:

  - Input the schema refuses is rejected with a 422, naming the rule (`required`, `type`, `minimum`, `minLength`, `format`, `enum`, ...).
  - `.default(() => ...)` runs on every call, at any depth, instead of once at build time.
  - The function and its permissions receive the parsed value, and refinements see the defaulted data. Async refinements run before permissions are checked.
  - Text from a query string or argv is no longer turned into numbers, dates or arrays for you. Use `z.coerce.number()` and `z.coerce.date()`. A comma-separated list is no longer split for you, and `z.preprocess` is not available (it is a transform, PKU491). Take a string and split it in the function. `z.coerce.boolean()` reads `"false"` as `true`.
  - An object schema decides what happens to keys it does not declare. `z.object` drops them, where the JSON Schema check used to refuse them with a 422. Use `z.strictObject` to refuse them, or set `"strictObjects": true` in `pikku.config.json`: the build then fails (PKU494) for any function input that holds an object that is not `z.strictObject`, and `pikku update --update` rewrites `z.object` in those input schemas for you.
  - An async refinement now runs before permissions, so a refinement that looks something up answers a caller who has a session but no permission.
  - `z.date()` anywhere in a function's `input` is a build error (PKU493): JSON carries no `Date`, so it can only refuse the text it is sent. Use `z.coerce.date()`. A `z.date()` in an output is unchanged. Generated database schemas now use `z.coerce.date()`.

  The generated JSON Schema (OpenAPI, clients) no longer requires a nested field that has a default, as it already did not for a top-level one.

- 5a9331c: A `pikkuWorkflowFunc` body that uses anything outside the workflow DSL (a call to a helper function, an unknown name, `while`, `break`, `JSON`, a service, ...) now fails the build with PKU641 and says how to fix it, instead of compiling to a graph that silently drops or guesses that part.
- 87d34ce: A function's Zod `output` is now typed from the schema's output side. A field with `.default()` or `.prefault()` is required there, as it is in `z.output`, where before it was printed optional (the input side). A workflow step that returns the result of `workflow.do(...)` now matches the function's own output type. Inputs are unchanged.
- Updated dependencies [07f6c52]
- Updated dependencies [ea76001]
- Updated dependencies [1bd1a93]
- Updated dependencies [8100875]
- Updated dependencies [87d34ce]
  - @pikku/inspector@0.12.128

## 0.12.1

### Patch Changes

- c85dd4f: Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
- 8dc3d59: New package: the Rust inspector engine (`pikku-inspect-rs`, built on tsrs) with prebuilt binaries for darwin-arm64, linux-x64 and linux-arm64 and a loader, `binaryPath()`. It used to ship inside `@pikku/inspector-go`'s `prebuilt/`.
- 29ebd71: `wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
- Updated dependencies [c85dd4f]
- Updated dependencies [8dc3d59]
- Updated dependencies [55134eb]
- Updated dependencies [29ebd71]
  - @pikku/inspector@0.12.127
