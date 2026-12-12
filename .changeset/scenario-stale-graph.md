---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku scenario run` holds back a scenario whose compiled graph comes from an older inspector (its `given`/`then`/`do` calls are plain RPC nodes, not wire calls) and fails the run with a reason that names the steps and says to regenerate, instead of failing every step with "tried to run '…' as an internal step".
