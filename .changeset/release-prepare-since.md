---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku release prepare --local --since <commit>` counts from the commit that is live. A release that was committed but never shipped is replaced, so its version is not skipped and its changes are not lost from the next changelog.
