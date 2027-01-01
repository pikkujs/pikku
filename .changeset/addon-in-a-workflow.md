---
'@pikku/core': minor
'@pikku/cli': minor
'@pikku/addon-flow': patch
'@pikku/skills': patch
---

Limit what an addon's function can run through the workflow that calls it. `workflow.do` and `workflow.waitFor` ran any function of the application. They now run the addon's own functions, those of the addons in its `uses`, and those named in the new `wireAddon({ functionGrants: ['chargeCustomer'] })`. Anything else throws `AddonStepNotGrantedError`.

`flow:fanout` needs a grant for the function it runs for every item. Set `scaffold.flow` to `{ "functionGrants": ["chargeCustomer"] }` in `pikku.config.json`, or pass `functionGrants` where you wire the addon yourself. `pikku import-n8n` lists the grants an imported workflow needs.

A bare name in an addon's own graph now means the addon's function, as it does in its DSL workflows. It ran the application's function with that name. Start a run again if it was suspended on such a node before the update.
