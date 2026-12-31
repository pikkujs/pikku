---
type: decision
title: A Rust inspector ships beside Go; Go is the oracle and parity is the exit criterion
description: Rust is the CLI default. Go is the parity reference and covers an unavailable default binary.
tags: [inspector, inspector-rust, inspector-go, tsrs, ci]
---

# A Rust inspector ships beside Go; Go is the oracle and parity is the exit criterion

Decided 2026-11-06.

```decision
chosen: Build `pikku-inspect-rs` (packages/inspector-rust) on the tsrs compiler
  crates, speaking the same JSON protocol as `pikku-inspect`. The CLI installs
  @pikku/inspector-rs and @pikku/inspector-go, each with its own prebuilt/
  targets. Rust is the default after parity. If the default binary is absent,
  the CLI selects Go before inspection. Explicit choices stay strict.
  Go remains the reference for parity.
rules-out:
  - Changing Go to match Rust, or "improving" behaviour in the port
  - Flipping the default on a feeling; the exit criterion is
    `inspector-parity/scripts/parity.ts` reporting every project
    byte-identical, with schemas, in CI
  - Retrying failed inspections with a different engine
  - A Node/esbuild/tsx dependency in the Rust engine: it is meant to be entirely
    native, so the Zod route has to be solved in-process or reported as a gap
because: The Go engine needs the typescript-go source vendored with generated
  shims and cannot expose the checker's internals the way a Rust crate can;
  tsrs is a Rust port of typescript-go, so one binary, no cgo, and a checker we
  can call directly. Both engines at once gives a differential oracle for the
  port at no extra test-writing cost.
```

## darwin-arm64 is built on Linux, since 2026-12-25

GitHub can fail to assign a hosted Mac runner, which held up releases. The
darwin-arm64 binary is therefore cross-compiled on Linux with `cargo-zigbuild`;
on nine projects its inspector output was byte-identical to the Mac build, with
and without schemas. This replaces the exception agreed 2026-12-23, which let a
reviewer release without it. Every target must ship. Linux cannot run the
binary, so the nightly macOS workflow starts it and checks its signature.

## Risks to keep in view

- **Upstream drift.** tsrs is pinned by git rev in `Cargo.toml`
  (`b135f86e4d13f5f5719aa0630001e3c860dc0d51`) and is a young project: it can
  change public API, checker behaviour and its required Rust (it pins 1.99.1,
  edition 2024, which CI mirrors in `.github/actions/setup-rust`). Moving the
  rev means re-running the parity harness and reading what moved; several
  checker methods are `pub(crate)` and reached through `_exported` wrappers that
  may not survive an update.
- **Go drift.** Go moves with typescript-go; the Rust port has to follow each
  Go change (PORTING.md lists which Go file each Rust module mirrors).
- **Glibc.** The Rust Linux binaries are dynamically linked (the Go ones are
  static), so they need a glibc at least as new as the CI runner's.

## What is not proven

- **Schemas.** The parity harness without `--schemas` is byte-identical on the 64
  projects. With schemas, the Zod route (Go converts in QuickJS) was the open
  part when this was written; the CI job `inspector-parity-schemas` is the
  measure and is non-blocking until it is green.
- **Corpus.** Parity is measured on the 64 projects in this repository. A user
  project using a pattern none of them use is untested; nothing guarantees
  agreement there.
- **Real `pikku all`.** One run of `pikku all` on recipes/functions with each
  engine produced 8 differing generated files of 265 (missing type aliases,
  a `WorkflowRunStatus` resolved to `null`, and two meta `position` offsets),
  so the generated output is not yet identical end to end.
- **Serve memory.** PORTING.md records that a long-lived `serve` leaks a
  program per `typeDiagnostics` request.

## Flipping the default

One commit changes the CLI's `DEFAULT_ENGINE` to `'rs'` (and the docs/tests that name the
default). Before keeping it: parity jobs green and made blocking, no open item
above that affects generated output.

### Decision: Go stays the default until parity is proven

The maintainer wants Go to remain the default for now, and Rust to become the
default once parity is met. The default-flip commit exists on the
`inspector-rs-wiring` branch and is deliberately not merged. Rust is opt-in
(`PIKKU_INSPECTOR=rs`, `--inspector rs` or the `inspector` config key) until
the exit criteria above hold: generated output identical end to end, schemas
natively on a clean checkout, and peak memory within Go's. Then that one commit
is merged.

## Gotcha: `serve` leaks, so it asks to be recycled

tsrs programs are `'static` and never freed. A long-lived `serve` measured
19 MB per `inspect` request on online-shop (88 MB at request 1, 1,993 MB at
request 100, where Go stays flat at about 177 MB) and about 3 MB per
`typeDiagnostics` on packages/core. The response that spends the budget (8
inspects or 100 diagnostics; `PIKKU_INSPECT_RS_SERVE_BUDGET` overrides the
first) carries `"recycle": true`; `InspectorSession` then stops sending to that
process, lets it answer what it already has, and starts a new one on the next
call. Peak over 100 requests: 232 MB. Fixing the leak in tsrs would make this
unnecessary.
