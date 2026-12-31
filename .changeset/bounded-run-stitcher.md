---
'@pikku/core': patch
---

Respect the total span budget even when one trace fills it. Late database frames, duplicate spans and ignored hops no longer keep an old run in memory ahead of newer ones. Close the live feed before its last publish so telemetry from the publisher cannot leave queued frames behind.
