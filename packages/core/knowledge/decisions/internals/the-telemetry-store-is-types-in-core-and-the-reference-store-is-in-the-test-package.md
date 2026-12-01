---
type: decision
title: The telemetry store is types in core, and the reference store is in the test package
description: '@pikku/core/telemetry-store is types only; MemoryTelemetryStore and conformance() live in @pikku/test/telemetry-store, so core carries no test runner import'
tags: core, telemetry, testing
---

# The telemetry store is types in core, and the reference store is in the test package

`TelemetryStore` and its row types are a contract that Studio's screens and
several backends (an in-memory store, a GreptimeDB addon, the cloud's
OpenObserve store) share. The owner rejected a package of its own for it, so it
lives in `@pikku/core/telemetry-store`, which is `export type` only. Importing it
costs a bundle nothing.

The reference store is in `@pikku/test/telemetry-store`: `MemoryTelemetryStore`
and `conformance(store, { ingest })`. The suite imports `node:test` and
`node:assert`, which is why it left core: it used to sit behind a server-tier
core subpath, and now core has no test runner import at all (see
[Test code lives outside core](../../../../test/knowledge/decisions/test-code-lives-outside-core.md)).

**What this rules out:** putting either value back in core, or in a barrel a
production server imports. A runtime that imports the interface must not load the
test runner.

**Semantics a backend must match** are written on the interface and enforced by
the suite: scope (`project` and `stage`, both required) isolates every read;
`logs` is newest first; `tail` orders by timestamp then a store-defined tiebreak and
never loses or repeats a record that shares one (a record arriving late, before
the cursor, is not guaranteed); the write half is optional, and a read-only store is
seeded through `conformance`'s `ingest` callback.

Backends are addons, not part of core.
