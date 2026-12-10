---
'@pikku/core': patch
---

fix(workflow): replay settles a step whose sub-workflow already finished, rather than treating it as a lost worker and starting another sub-workflow
