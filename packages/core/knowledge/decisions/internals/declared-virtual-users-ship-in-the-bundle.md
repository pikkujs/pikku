---
type: decision
title: Declared virtual users ship in the bundle, never read from disk
description: The bootstrap imports workflow/pikku-virtual-users-meta.gen.ts, which registers the declared virtual users and each environment's production flag in pikkuState(null, 'virtualUsers', 'meta'), so code outside the generated virtual-users module can read them in a deployed unit
tags: core, cli, virtual-users, deploy
---

# Declared virtual users ship in the bundle, never read from disk

`pikkuWorkflow` writes `workflow/pikku-virtual-users-meta.gen.ts` (`config.virtualUsersMetaFile`)
outside an addon, and `allWorkflow` adds it to the bootstrap imports unconditionally,
beside the analytics meta. The module calls
`pikkuState(null, 'virtualUsers', 'meta', { virtualUsers, environments })`. The slot is
`null` until it runs (`types/state.types.ts`).

- **Why state and not `metaService.getVirtualUsersMeta()`.** That reads
  `workflow/virtual-users.gen.json` from the output directory. No deploy runtime has
  that directory, which is the reason in
  [declared analytics events ship in the bundle](declared-analytics-events-ship-in-the-bundle.md).
  `@pikku/addon-admin`'s `admin:runVirtualUser` and `admin:setVirtualUserSchedule`
  read the slot. They cannot import the project's generated `virtualUserConfigs`.
- **Why not register from `scenarios/pikku-virtual-users.gen.ts`.** That module
  imports `createHttpVirtualUsers` and so the conversation and agent runner. A
  production bootstrap must not load those (`production-barrels-stay-lean.test.ts`).
  The meta module imports only `@pikku/core/state`.
- **Environments carry only `production`.** The same projection the generated
  `virtualUserEnvironments` uses. An environment's `apiUrl` and paths belong to the
  machine running `pikku scenario`.

**What this rules out:** reading the declarations off disk in a request path, and
loading the virtual-user runtime to learn which virtual users exist.
