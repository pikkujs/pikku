---
'@pikku/addon-broker': patch
---

Generate the connector catalogue as a module with literal imports, so a host that bundles the broker can load the catalogue and every connector instead of crashing on boot with `Cannot find module './connectors.json'`.
