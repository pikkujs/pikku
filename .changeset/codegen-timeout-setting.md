---
'@pikku/cli': patch
---

`PIKKU_CODEGEN_TIMEOUT_MS` sets how long `pikku ci` and `pikku deploy` wait for each backend's or unit's codegen, for slow computers such as a Raspberry Pi. The default stays 60 seconds, and running out of time now says so instead of only "Command failed".
