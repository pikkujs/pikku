# Pikku idiom

The code that survives is the code that uses what Pikku already gives you.

- Does the function get everything from `data`, `services` and `session`?
- Does it import another function's file, where `ref()` or `rpc` belongs?
- Is `rpc` passed into a helper? That hides the call from the deploy planner.
- Is `lib` pure, or does it do I/O or import app code?
- Is there `process.env`, `node:fs` or raw `fetch` in a function?
- Does code outside a function read `process.env` where it has, or could be handed, the `variables` service: a config loader, a CLI command, a service factory? The runtime passes the environment to platform services. Check that the application uses the injected services.
- Is a default set once, where the config is built, or is the same fallback repeated wherever the value is read (`config.x ?? join(rootDir, '.default')`)? Each copy can drift, and an override added in one place misses the rest.
- Does each declared flag do what it implies? A flag that writes nothing still reads as if it works.

## Before accepting a new primitive

- Find the closest working example in the base revision. Follow a caller through generated code, middleware, services, storage and cleanup. Look for an equivalent under a different name. Cite the symbols you checked.
- Check dependency direction. Does a general service now import a specific consumer, maintain another index for it or give it a separate delivery path? Ask the consumer to compose the existing services first. Verify that an ordinary backend, relay or lifecycle hook still observes the operation. A passing test that calls only the new helper can miss the bypass.
- For each new class, service, store, table or registry, ask which operation the existing owner cannot perform. Could one method or an optional field on its contract provide the missing guarantee? Name the concrete gap. Check whether two implementations could now disagree on identity, expiry, authorization or cleanup.
- Compare the public API with a sibling and show the smallest real call site. Use `define…` for definitions and `wire…` for wiring. Question a new `create…` spelling for either. Ordinary construction helpers can still be factories. Check existing metadata, permission, scope and session types before adding options or a second identity model.
- Turn each optional feature off independently. Which guarantees still belong to the base lifecycle? Check default, enabled, disabled and unsupported paths. Trace a generic extension through a second consumer without adding a switch on a particular app, service or model.
- Keep domain behaviour with its addon. A shared type can belong in core. Require a framework-wide reason for runtime logic, inspector changes or a new package. Check that the generated client and the live handler enforce the same contract. For a read-only function binding, check for explicit `readonly: true` at execution as well as discovery.
- Trace a change through every supported backend, including the in-memory implementation. Check migration, existing callers, bundle impact and hot-path reads and writes. Flag duplicated helpers and unrelated responsibilities bundled into one file. Name the smaller change, its owner and what could be removed. File length alone is weak evidence.
