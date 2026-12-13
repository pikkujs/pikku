---
type: decision
title: A gateway with no setup in any definePlugin is PKU372, and two definePlugin calls are PKU371
description: Gateway setup lives in definePlugin keyed by platform, a wired gateway without one warns or fails under strictMeta, and a second definePlugin in a package is an error naming both files
tags: [inspector, studio, gateway]
---

# A gateway with no setup in any definePlugin is PKU372, and two definePlugin calls are PKU371

Studio walks a person through connecting a chat-app gateway. The steps are data
a package declares in `definePlugin({ gateways })`, keyed by the `platform` of
the `wireGateway`, so they are read statically like every other field and no
backend runtime code carries them.

**Why a check at all.** A gateway nobody can set up in Studio is a gateway that
works only for the person who wrote it. The check is the reminder, in the build.

**Strict.** Like PKU586, it is a warning without `--strict-meta` and a critical
with it, and `pikku validate --strict --codegen` passes `--strict-meta`. It is
not always a failure because a gateway can be wired for a platform whose setup
is still being written, and a warning on every build is enough pressure.

**Where it is checked.** In finalize (`validateGatewaySetup`), not in the
visitor, because the answer needs the gateways of the whole project and the
`gateways` of the app's own `definePlugin` and of every addon wired with
`ui: true`. An addon wired without `ui: true` contributes no Studio metadata, so
its setup does not count. The check is in both engines, and the Rust one reads
the same state.

**What is not checked.** A `wireGateway` with no `platform` has no key to look
up. The `secret` of a `keys` step is not checked against the secrets the
project declares: the adapter reads it at runtime, and nothing static ties the
two.

**Not PKU360.** PKU360 to PKU364 are retired (see MIGRATION.md), so the codes
are PKU371 and PKU372.

**Two definePlugin calls.** The visitor kept the last one it saw, so a second
`definePlugin` silently replaced the first and its screens disappeared. A
package has one, and a second is PKU371 naming both files; the first stays as
the package's declaration.
