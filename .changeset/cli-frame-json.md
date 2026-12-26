---
'@pikku/core': patch
---

The frames a CLI channel sends type their data as `JSONValue`, so `pikku all --failOnError` no longer reports the generated `cliRaw` and `cliRequireSession` (PKU466).
