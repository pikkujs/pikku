---
'@pikku/cli': patch
---

The generated messaging functions (`sendMessage`, `configureMessaging`, `getMessagingConfiguration`) declare the data of a message and the target of a destination as `JSONValue` instead of `unknown`. An app with `scaffold.messaging` passes `pikku all --fail-on-error` again (PKU466). Their contracts change: record them again with `pikku versions update`.
