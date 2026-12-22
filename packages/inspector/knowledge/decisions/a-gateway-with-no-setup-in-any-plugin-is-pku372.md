---
type: decision
title: A gateway with no setup in any definePlugin is PKU372, and two definePlugin calls are PKU371
description: Gateway setup lives in definePlugin keyed by platform, a wired gateway without one warns or fails under strictMeta, and a second definePlugin in a package is an error naming both files
tags: [inspector, studio, gateway]
---

# A gateway with no setup in any definePlugin is PKU372, and two definePlugin calls are PKU371

Studio walks a person through connecting a chat-app gateway. The steps are data
a package declares in `definePlugin({ gateways })`, keyed by the `platform` of
the `wireMessaging`, so they are read statically like every other field and no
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

**What is not checked.** A `wireMessaging` with no `platform` has no key to look
up. The `secret` of a `keys` step in an addon's `definePlugin` is not checked
against the project's secrets: the addon's secrets are its own, lent with
`secretGrants`.

**The secret of a keys step (PKU373).** In this app's own `definePlugin` the
secret must be one `defineSecret` declares (`declaredSecretNames`, the set
PKU951 uses); otherwise a warning, a critical under `--strict-meta`. The typed
`definePlugin` takes the ids as its third type argument. PKU373 is free; PKU360
to PKU364 are retired.

**Empty setup.** `setup: []` is PKU345: it gives Studio nothing to walk through.

**Not PKU360.** PKU360 to PKU364 are retired (see MIGRATION.md), so the codes
are PKU371 and PKU372.

**Two definePlugin calls.** The visitor kept the last one it saw, so a second
`definePlugin` silently replaced the first and its screens disappeared. A
package has one, and a second is PKU371 naming both files; the first stays as
the package's declaration.
