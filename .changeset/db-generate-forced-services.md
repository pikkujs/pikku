---
'@pikku/cli': patch
---

`pikku db generate` writes the tables of services named in `forceRequiredServices`. They were left out, so an app that uses such a service only inside its own services started without its table.
