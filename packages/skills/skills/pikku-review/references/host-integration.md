# Review the host integration

Start with the user's requested runtime and a working sibling package. Trace each supported host separately. A clean `pikku validate` can miss a nested package or a project with an adapter installed.

## Critical checks for pure helpers

Read the implementation and imports of every changed `lib/` module. A helper computes its result from its arguments. A mutable argument type alone is fine. Check for writes to shared state, clocks, randomness, network requests and database access. A file containing only interfaces fails this check too.

- Put Pikku functions, including atomic declarations such as `reserveBudget = pikkuAtomicFunc(...)`, in `functions/`. Check aliased imports as well.
- Put shared contracts and interfaces in `types/` and validation schemas in `schemas/` or alongside their owning declarations.
- Put domain operations and persistence in classes under `services/`. Follow the host's data access conventions. Where the host uses Kysely, check that it supplies the typed database and owns connection shutdown. Flag a second driver or pool opened by the addon. Check transaction boundaries and acknowledgement order for background imports.

## Critical checks for service ownership and tree shaking

Start at the consumer too. Search runners, handlers and middleware for constructors, module-level maps, `WeakMap` caches and lazy fallbacks around optional services. Trace what each value owns. If a runner creates a missing singleton and keys it by the services object, it has become a second service factory. Flag that misplaced construction as blocking. Identify the existing host factory, verify that an injected implementation wins, then check a missing service, a replaced service bag, two hosts and shutdown. A cache of derived values with no independent service lifetime is a different case.

1. Locate the service class under `src/services/` and its type in the application's service declarations. Flag a missing class, an implementation in `lib/` or a group of methods returned inline.
2. Trace the constructor to `services.ts` in the owning app or addon. Check `requiredSingletonServices.<name>` or `requiredWireServices.<name>` **before** importing heavy implementations, reading credentials or opening connections. Check the package’s imports map. With `#pikku/*.js` mapped to `./.pikku/*.ts`, use `#pikku/pikku-services.gen.js` in apps and `#pikku/addon/pikku-services.gen.js` in addons. If the addon already maps that alias into `./.pikku/addon/*.ts`, use `#pikku/pikku-services.gen.js`. A configuration check alone still starts configured services in units that never use them.
3. For platform infrastructure, check the platform factory's `requiredServices` context. Follow the actual names from the consuming unit through the parent and addon manifests. An injected dependency can have a different name from the service that requires it.
4. Follow dependencies through constructors and lifecycle hooks. Check a unit that uses a database only through an API client and a unit that starts a service only in a hook.
5. Prove the negative case. Run a configured unit with no direct, transitive or lifecycle requirement. A client import, secret lookup, open socket or background worker in that unit is a blocking finding. Also check that an active unit can start and stop cleanly. Record separate evidence for bundle exclusion and skipped initialization.

## Host and addon boundaries

- **Platform services.** Trace every host-owned connection, process and credential from `pikkuPlatformServices` to the consuming factory. Flag a custom startup phase, global registry or wire-file callback that recreates platform service composition. When an optional addon depends on another platform module, check the order of the repeated `--platform-services` arguments and the standalone provider's `--platformServices` arguments. Run a compiled host with the required settings. Verify the addon also unlinks cleanly. An extension that contributes application features can still belong to the host.
- **Service implementations.** Look inside each factory's return value. Flag an inline object that owns mutable state, manages resources or implements a group of domain operations. Expect a named service class in `src/services/`, with its dependencies passed in by the factory and its type reused by the service declaration. A plain record of constructed services is fine.
- **Launch.** Follow the package scripts through every imported entry. Who creates config, services, the HTTP listener and scheduler? Who handles shutdown? Flag an ordinary Pikku app that duplicates any of these in a custom launcher. Expect `pikku dev`, `pikku serve` or the standalone provider. If the user asked to own the server, compare against the matching Pikku recipe. An installed adapter alone proves nothing about that intent.
- **Service construction.** Follow dependencies all the way from the host to the function. Does `pikkuServices` or `pikkuAddonServices` construct the application's services, or merely return an object assembled by a launcher? Flag service composition hidden in `lib/` and clients that bypass injected services. Check who opens and closes each connection. A credential-bearing URL belongs in secrets.
- **API choice.** Check the caller's contract. Management actions belong behind the host's authenticated RPCs. Use `pikkuListFunc` for native paged lists. A public protocol that requires a different envelope can use a separate `pikkuFunc` and HTTP wiring. Check the exact response and permissions for each.
- **Host middleware.** Which settings does global middleware read while running inside an addon? Compare with sibling addons' `variableGrants` and `secretGrants`. Test with the smallest permissions the path needs. A missing grant can turn an expected 401 into a 500 before dispatch.
- **Evidence.** Trace the test from the host's real registration through services, auth and storage to an allowed and a denied request. Would the test still pass if the production host stopped supplying a dependency? Check for copied wiring, a fake app, fixed sessions or a stubbed owner query. Report exactly what those tests prove and which integration claims remain unverified. A mock external provider is fine when testing the host.

Cite the script, factory and test lines that establish the finding. Use `fix` for redundant machinery and record gaps in coverage. Use `bug` when you can show a failed requirement, such as a supported startup command exiting because only the test injects a required service.
