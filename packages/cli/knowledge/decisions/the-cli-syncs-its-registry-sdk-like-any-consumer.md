---
type: decision
title: The CLI syncs its registry SDK like any consumer
description: The CLI calls the addon registry through the registry's own SDK, which its build syncs into .pikku/remote like any consumer's; only pikku-addons.lock is committed
tags: cli, addons, registry, sdk, build
---

# The CLI syncs its registry SDK like any consumer

The CLI resolves versioned `wireRemoteAddon` packages against the addon
registry, and it calls the registry the way a project calls any hosted addon:
`src/registry.wiring.ts` wires `@pikkustudio/addon-registry@^0.12.1` with
`wireRemoteAddon`, and `pikku all` and `pikku update` call
`registry:resolveSdk`. The request and response types come from the registry's
SDK, not a hand-written client.

**The SDK is never committed, the lock is.** `.pikku` is generated output,
like `dist`. `pikku-addons.lock` is committed, as `bun.lock` is, so every build
fetches the same SDK and checks it against the lock's sha512.

**The build bootstraps from the published CLI.** The build resolves the latest
CLI once, or accepts an explicit release through `PIKKU_CLI_VERSION`. The
published CLI generates the first set of types. Its inspector must understand
the same metadata as its generators. During the messaging rename, CLI 0.12.231
could install inspector 0.12.134 and then fail reading `gateways.meta`. The
temporary bootstrap manifest keeps that release on inspector 0.12.133 and
its matching Rust engine. Later releases use their own dependency ranges.

The local CLI then regenerates its own types. Both stages can use the SDK cache
in `.pikku/remote`, which survives the clean step. The lock check decides
whether a cached SDK can be reused.

**The registry serves its own SDK** from `api.appi.studio`, so every
build, CI included, syncs it and checks it against the lock.
`PIKKU_CLI_WITHOUT_REGISTRY_SDK=1` only affects the second stage.
A cold bootstrap still needs the registry. The second stage runs with the wiring
hidden and the lock restored afterwards, the wiring import is appended again,
and `remote-addon-sync.ts` types `registry:resolveSdk` from a contract it
mirrors instead of the generated map:

```ts
type RegistryResolveSdk =
  FlattenedRPCMap extends Record<'registry:resolveSdk', infer Contract>
    ? Contract
    : UnsyncedRegistryResolveSdk
```

A CLI built this way still wires and calls the registry at runtime; only the
compile-time types differ.

**Tests** never touch the network or a synced SDK. `remote-addon-sync.test.ts`
syncs the CLI's real `src/registry.wiring.ts` against `test-fixtures/registry-sdk/`,
a cut-down SDK, through a fake registry. It also checks that the committed lock
makes the build ask for exactly the pinned version.

**What this rules out:** a vendored SDK drifting from what the registry serves,
a hand-written registry client, and a release blocked on the registry
publishing its SDK.
