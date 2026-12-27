---
type: decision
title: A function written inline in a wiring declares its unknowns as a named one does
description: PKU492 leaves alone the places an inline function's own input and output types say unknown; before, every unknown in one was a PKU492, and Pikku's generated webhook routes are inline
tags: [inspector-go, inspector-rust, schemas, pku492, webhooks]
---

# A function written inline in a wiring declares its unknowns as a named one does

Decided 2026-12-20. PKU492 reports a generated schema that admits anything or
nothing at a place its source did not write `unknown`. What the source wrote is
recorded while functions are visited (`recordDeclaredUnknowns`), against the
schema names the input and output will be generated under.

A named function recorded it; a function written inline in a wiring
(`wireHTTP({ func: pikkuSessionlessFunc({ ... }) })`, `wireQueueWorker`) did
not. Its types are resolved on a separate path (`resolveFuncConfigTypes`, in
`group_http.go` and `group_http.rs`), from the config's `func` signature or
type arguments, and that path never recorded anything. So every `unknown` in an
inline function's input or output was a PKU492.

That mattered because Pikku generates inline functions itself. The routes and
the worker for a webhook source (`.pikku/webhooks/pikku-webhook-sources.gen.ts`)
take `Record<string, unknown>` (whatever the provider sent) and a job whose
`event.data` is `unknown`. A publish runs `pikku all --failOnError`, where PKU492
is an error, so every app with a `wireTriggerWebhookSource` failed to publish at
"Generating code". A plain `pikku all` only prints it, which is why local runs
and the webhooks verifier did not catch it.

`resolveFuncConfigTypes` now records the unknowns of each type it resolves, as
the named path does. A hole the source did not write (a `never` element) is
still a PKU492. The webhooks verifier runs codegen through `codegen.mjs`, which
fails on any PKU492: the verifier trips other diagnostics on purpose, so it
cannot run under `--failOnError` as a whole.
