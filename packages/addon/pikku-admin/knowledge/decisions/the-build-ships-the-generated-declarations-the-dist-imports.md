---
type: decision
title: The build ships the generated declarations the published .d.ts files import
description: tsc does not emit a .d.ts input, so the build copies pikku-custom-types.gen.d.ts into dist by hand; without it a skipLibCheck consumer types every admin:* RPC as any
tags: admin, build, types, dist
---

# The build ships the generated declarations the published .d.ts files import

`pikku all` writes `.pikku/addon/pikku-custom-types.gen.d.ts`, and the RPC maps
under `.pikku/addon/rpc/` import it as `../pikku-custom-types.gen.d.js`. A
`.d.ts` is an input to `tsc`, not something it emits, so the `build` script in
`package.json` copies it into `dist/.pikku/addon/` beside the RPC, agent and
workflow declarations it already copied.

Without it, the published `rpc/pikku-rpc-wirings-map.gen.d.ts` imports a file
that is not in the package. A consumer with `skipLibCheck` gets no error, and
every `admin:*` RPC's input and output resolves to `any`.

The copy is not silenced with `|| true`: `pikku all` always writes the file for
an addon, so a missing one is a broken build. `@pikku/addon-altcha` has the same
build line, and `@pikku/addon-graph`'s `build.sh` copies every `.d.ts` under
`.pikku/addon`.

`verifiers/addon-dist-types` checks every relative import in every built addon's
published `.d.ts` resolves to a file in its `dist`.

**What this rules out:** adding a generated `.d.ts` that an emitted declaration
imports without copying it into `dist`.
