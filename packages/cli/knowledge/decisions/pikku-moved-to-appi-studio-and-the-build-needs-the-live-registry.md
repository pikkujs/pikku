---
type: decision
title: Pikku moved to appi.studio and the build needs the live registry
description: pikkustudio.app is retired; the registry, console and git hosts are under appi.studio, and every CI build syncs the CLI's SDK from the live registry
tags: cli, addons, registry, ci, domain
---

# Pikku moved to appi.studio and the build needs the live registry

`pikkustudio.app` is no longer used. The hosts are `https://api.appi.studio`
(API and addon registry, answers `registry:resolveSdk`),
`https://console.appi.studio` (the console, formerly `cloud.`) and
`https://git.appi.studio`. `DEFAULT_ADDON_REGISTRY` and the cloud CLI's
`DEFAULT_API_URL` point at `api.appi.studio`, and the console URL is derived by
swapping `api.` for `console.`.

**The build depends on the live registry.** The CLI's own `pikku all` syncs its
remote addon SDKs (`registry`, `cloudApi`) from the registry, so when the
registry host fails, every CI `Build` fails: the SDK cannot sync and the
inspector stops with PKU338 "critical diagnostics". This is how the retired
domain surfaced. `PIKKU_CLI_WITHOUT_REGISTRY_SDK=1` does not make a cold offline
build work: `build.sh`'s bootstrap stage runs the published CLI's `all` with the
registry wirings still in `src/`, so with no cached SDK and no route to the
registry it stops on PKU338 before the flag hides the wirings. The flag only
helps once the SDKs are already synced into `.pikku/remote/`.

**A saved login moves with it.** `pikku cloud` reads a login saved against
`https://api.pikkustudio.app` (its `defaultApiUrl` and the token keyed by it) as
`https://api.appi.studio`, so an existing login does not keep calling the
retired host. A custom saved api url is left alone.

**Projects pinned to the old SDK versions.** The new registry serves only
`@pikkustudio/addon-registry` 0.12.1 and `@pikkustudio/addon-cloud-api` 0.0.3.
A project whose `pikku-addons.lock` and wiring range pin 0.12.0 or 0.0.2 cannot
sync until it widens the range and re-syncs; the lock records no registry url,
so the default host is asked for the pinned version.

**What this rules out:** treating the registry host as a default only for
users. Changing it is a change to how Pikku itself builds.

**The bootstrap stage names the registry in `pikku.config.json`.** `build.sh`
bootstraps with the newest published CLI, whose built-in default is still the
retired host, so `packages/cli/pikku.config.json` sets
`"registry": "https://api.appi.studio"`. Drop it once every published CLI
defaults to `appi.studio`.

**The new registry serves different versions.** It publishes
`@pikkustudio/addon-registry` 0.12.1 and `@pikkustudio/addon-cloud-api` 0.0.3
and not the 0.12.0 and 0.0.2 the old one held, so the wirings, the cloud
addon's `pikku.uses` and both `pikku-addons.lock` files pin those. The
registry is the source of truth for the lock's sha512.
