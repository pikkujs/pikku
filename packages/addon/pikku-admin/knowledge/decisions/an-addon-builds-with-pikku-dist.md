---
type: decision
title: An addon builds with pikku dist
description: tsc does not emit .d.ts inputs or generated json, so an addon's build runs pikku dist after tsc instead of copying files by hand
tags: admin, build, types, dist
---

# An addon builds with pikku dist

`pikku all` writes declarations such as `.pikku/addon/pikku-custom-types.gen.d.ts`
and json meta that `tsc` compiles around but never emits. `pikku dist`, run after
`tsc`, carries all of them into `dist`. `@pikku/addon-admin`,
`@pikku/addon-altcha` and `@pikku/addon-graph` build this way, as a scaffolded
addon does.

They used to copy chosen files with `cp`, which missed the custom types: the
published RPC maps imported a file that was not in the package, and a consumer
with `skipLibCheck` saw every RPC's input and output as `any`, with no error.

`verifiers/addon-dist-types` checks every relative import in every built addon's
published `.d.ts` resolves to a file in its `dist`.

**What this rules out:** copying generated files into `dist` by hand in an
addon's build. A file `pikku dist` leaves out is fixed in `pikku dist`.
