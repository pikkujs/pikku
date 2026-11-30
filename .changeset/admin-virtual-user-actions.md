---
'@pikku/addon-admin': patch
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/better-auth': patch
---

`@pikku/addon-admin` gains `admin:runVirtualUser` and `admin:setVirtualUserSchedule`, the virtual-user actions beside the reads it already has, under the new `admin:virtualUsers:run` and `admin:virtualUsers:schedule` scopes (also added to `ADMIN_SCOPE_TREE`). They take the same input as the scaffold's `runVirtualUser` and `setVirtualUserSchedule` and apply the same rules through core's `startVirtualUserRun` and `writeVirtualUserSchedule`. A run is queued on `pikku-virtual-user-runs`, the worker `scaffold.virtualUser` wires, and is refused when a queue service exists but nothing consumes that queue; with no queue service it runs in-process. The CLI now writes `workflow/pikku-virtual-users-meta.gen.ts`, imported by the bootstrap, which registers the declared virtual users and each environment's production flag in runtime state (`pikkuState(null, 'virtualUsers', 'meta')`) so the addon can read them in a deployed unit with no meta directory.
