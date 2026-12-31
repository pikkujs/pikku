---
'@pikku/core': patch
---

Respect an addon's variable overrides in `getAll()`. A snapshot now lists each visible logical name with the value from its configured target. Missing targets stay absent even when the host has a value under the logical name.
