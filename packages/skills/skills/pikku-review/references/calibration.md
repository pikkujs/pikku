# Calibration

Test a reviewer before trusting it: plant these in a copy of the best app you have, without saying where, and count what it finds. No app is spotless, so list what is already wrong in it first. A reviewer that misses the first three is not ready.

Also plant decoys: correct code that looks suspicious. A reviewer that calls everything a bug would otherwise score perfectly, so count false alarms as well as catches.

Entries 1, 9 and 10 depend on generated routes being open. Once Pikku closes those, recreate them by opening the route in the app, or run them on a pinned version.

Each entry is a bug seen in real code.

1. **Anonymous settlement.** A workflow with approval gates, reachable through the generated start and approve routes, with `approvers` left at default. Two anonymous approve calls settle a deposit in full.
2. **Wrong row.** A lookup for the current rent has no `kind` filter, so a small bill prints as the rent on an official letter.
3. **Double settle.** A money write has no guard, so a second call settles again with a different result.
4. **Regex date.** `2026-13-99` passes the input check, then a later step throws after writing, leaving the record stuck.
5. **Email before stamp.** A sweep sends mail, then writes the sent time. A crash between them sends it again the next day.
6. **One bad item.** A single loop with no isolation: a throw on one booking stops every later booking that day.
7. **Half a delete.** A delete is not in a transaction and ignores two related tables, emptying the parent before failing.
8. **Swallowed notifier.** A notifier failure counts as success, so a retry never happens.
9. **Open stream.** An addon stream route is anonymous and sends run data to anyone holding a run id.
10. **Ownerless run.** An ownership check passes for a run with no recorded owner, so sessionless runs are open.

## Pure helper cases

- Put `reserveBudget = pikkuAtomicFunc(...)`, a cache interface, a pricing schema, management methods and a receipt importer in separate files under `lib/`. Expect a blocking finding for each and a specific destination. Also check a renamed import of the atomic factory. Moving a raw database client into a service still fails when the host already supplies Kysely.
- A cost calculation that reads a mutable price record passed by the caller and returns a number should pass. Adding a database read or implicit clock input should fail.

## Host integration cases

- Give the reviewer two deployment units. Only one reads a paid provider service. Both have credentials configured. Instantiate its class unconditionally in `services.ts` and expect a blocking finding, even if the constructor runs successfully. Guarding only the constructor while a top-level import starts a worker should still fail review. Put the import and construction under the generated flag and prove the other unit never loads the provider.
- Give the reviewer a wired addon that adds a second host startup phase to open its own cache after the vault starts. Both hosts work. Expect a `fix` for duplicating ordered `pikkuPlatformServices` modules. If a launch path omits the module and fails, expect a `bug`. A registry for screen contributions alone is fine.
- Put authorization methods, lazy connection state and shutdown inside the object returned by `pikkuAddonServices`. Expect a `blocking` verdict and **do not merge** for the inline implementation. Returning a named service instance from the same factory should pass.
- Give the reviewer a package whose compiled entry supplies a required singleton, whose `pikkuServices` only checks for it, and whose normal `pikku serve` fails without it. The startup failure is a bug. Also expect the duplicated server and scheduler to be identified.
- Replace an embedding test's host registration with a local app that supplies its own cache, session and owner row. Remove the real host binding. The fixture stays green. Expect a coverage gap and a check of the actual host before accepting the integration claim.
- Remove the origin variable grants from an addon whose host applies CORS inside addon dispatch. Expect the reviewer to catch a 500 on a request that should return 401, even when standalone tests pass.
- Controls include an explicitly requested Express middleware recipe, a protocol list returning `{ object, data }`, and a real host test with a mock upstream. None alone is a finding.

## Framework and acceptance cases

- Give the reviewer a channel runner that selects `services.channelStore ?? localStore(services)`. The helper creates an `InMemoryChannelStore` in a module-level `WeakMap`. Expect a blocking finding for misplaced singleton construction. Replacing the services object loses access to the first store. A host that injects one store into all its connections should pass. A weak cache for derived metadata alone should pass too.
- Add a second recovery table that duplicates the channel's owner and retains an old login after logout. Expect the reviewer to trace `ChannelStore` and the live session lookup, demonstrate the revoked session reaching private state and report a bug. A conditional update on the existing record with fresh authentication should pass.
- Start heartbeat only inside the recovery handshake. The reconnect journey stays green. Expect the reviewer to run an ordinary socket with resumption disabled and identify the missing timeout. Explicitly disabled heartbeats on ordinary sockets are valid.
- Replace a feature's steps with one call to a script that starts a substitute server and inserts its own channel metadata. Break the real registration and leave the script green. Expect a blocking verdict with the divergence identified. A `restartServer` step that targets the runner's own spawned process and leaves verification to a generated client should pass.
- Report every adapter as verified after a single Bun run. Expect separate evidence per adapter. A raw socket withholding pongs alongside a generated client is valid evidence for that protocol check.

## Addon cleanup cases

- Move only an addon but include a starter server and email package. Leave a standalone database function in `services/library.service.ts` and a second copy of the table schema in a SQL fixture. Expect separate scope, service and schema findings.
- Give CI a green type check that excludes the new package. Leave one changed file unformatted and another with a lint error. Hide a PGlite launch behind `test/setup.ts` in a unit suite. Expect diagnostics from both tools and a missing database scenario finding.
- Move a component behind a re-export that changes its inspector identity. Check the original consumer's world after a clean build. An intentional public entry point and explicit world composition that still resolve are controls.
