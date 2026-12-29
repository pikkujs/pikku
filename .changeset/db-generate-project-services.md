---
'@pikku/cli': patch
---

`pikku db generate` also creates the storage of services that only a project's own `pikkuServices` setup uses, such as leases. `pikku dev` and `pikku serve` already provided those services, so such an app started and then failed on its first lease.
