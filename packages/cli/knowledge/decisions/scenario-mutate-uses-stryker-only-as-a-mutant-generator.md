---
type: decision
title: scenario mutate uses Stryker only as a mutant generator
description: Only @stryker-mutator/instrumenter is used, because Stryker's instrumented code breaks pikku's inspector and the full package does not run in the compiled binary; each mutant is spliced into the source and run through the real scenario command
tags: cli, scenario, mutation-testing, stryker
---

# scenario mutate uses Stryker only as a mutant generator

`pikku scenario mutate` asks `@stryker-mutator/instrumenter` where the mutants
are (source text in, location and replacement out) and runs each one itself:
splice into the source, `pikku all`, `tsc --noEmit`,
`pikku scenario run --spawn --flows`. Killed means a scenario printed `FAIL`;
survived means the run passed; everything else is inconclusive and counts
neither way.

## Why not run Stryker's own runner

Stryker's instrumentation wraps config objects and function bodies in
`stryMutAct(...) ? {} : {...}`. The inspector then cannot see the function, so
`pikku dev` serves `RPC function not found` with no mutant active.

Inspecting once on clean source (`--stateOutput`) and running instrumented code
with `--stateInput` was tried and does not help: the flag only reaches the
parent process, and the codegen children `pikku dev` starts re-inspect the
instrumented source.

## Why only the instrumenter is a dependency

It is a normal, exactly pinned dependency of the CLI, so the command needs
nothing installed in the project. `@stryker-mutator/core` added more than twice
as much to an install, needs a sandbox copy of the project to generate the same
list, and reads files at startup that a `bun build --compile` binary does not
carry. The typescript checker only pre-filtered what the `tsc` stage catches.

## The two patches

`patches/` replaces two runtime lookups that find nothing inside the compiled
binary: the Babel presets `require.resolve`d by the instrumenter's TypeScript
parser, and the schema JSON `@stryker-mutator/api` reads from disk. `bun patch`
only affects this repository, which is what builds the binary; an npm install
gets the unpatched packages and resolves both from `node_modules`.

Bumping the version means redoing the patches. `bun build --compile` succeeds
without them, so `scripts/check-cli-binary-mutants.mjs` runs the built binary in
CI. `svelte/compiler` is left external: it only parses `.svelte` files.

## The compiled binary

Everything the command starts is this same CLI (`currentCliInvocation()`): the
codegen children, the per-backend codegen and the spawned dev server, which used
to be `npx pikku dev`. A `bun build --compile` binary has no script at
`process.argv[1]` to run again, so the old form failed in it at the first
`pikku all` of any project with a backend. The binary is built with
`--compile-autoload-package-json`, without which it cannot import a project's
`#imports` or packages (`better-auth`, `@pikku/core`).
`scripts/check-cli-binary-mutants.mjs` runs a whole mutation test from it.

## The source is mutated in place

A copy of the project was not used: a package in a monorepo resolves its
tsconfig and workspace dependencies through paths outside its own directory. So
the guarantees are on the one writer of user source
(`scenario-mutate-source.ts`):

- a file is only mutated if it still reads as when its mutants were generated,
  and only restored if it still reads as the command left it, so an edit made
  during a run is never overwritten;
- the original is written to `.pikku-mutate-recovery.json` before the file is
  touched, and the next run restores from it after a SIGKILL or a power loss;
- SIGINT, SIGTERM and SIGHUP restore before exiting.
- a run holds `.pikku-mutate.lock` for its whole length, so a second run in the
  same project is refused instead of replacing the first one's recovery record;
  `--list` changes nothing and does not take it.

## Gotchas

- A mutant can loop forever. The server it runs in then ignores SIGTERM, and it
  has its own process group, so killing `scenario run` does not reach it.
  `spawnDevServer` appends the group to `PIKKU_SERVER_PID_FILE`, and the command
  SIGKILLs whatever is still running.
- The verdict is read from the report lines (`PASS`, `FAIL`, the summary,
  `Server exited`) collected as the output streams by, with colour codes
  removed, because the output kept for diagnostics is a bounded tail and an early
  `FAIL` would fall out of it.
- The baseline `tsc` runs after the clean codegen, so stale generated imports do
  not switch type-checking off for the whole run.
- The clean code is run first: a scenario that already fails (or never runs)
  would otherwise "kill" every mutant and report 100%.
- The baseline `tsc` must pass for mutants to be type-checked; the command warns
  with the compiler output when it does not.
