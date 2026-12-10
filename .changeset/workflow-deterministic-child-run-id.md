---
'@pikku/core': patch
---

fix(workflow): a sub-workflow runs under an id derived from its step, so a start cut off before its link was recorded is found again instead of started a second time
