---
'@pikku/core': patch
'@pikku/cli': patch
---

`pikku dev` can hand the messages an app sends to its host instead of the provider. A `--platform-services` module exports `createMessageCatcher(env)`; what it returns takes the direct and routed sends of every messaging provider, email included. Builds and `pikku serve` ignore it.
