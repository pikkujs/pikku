---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

`messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.
