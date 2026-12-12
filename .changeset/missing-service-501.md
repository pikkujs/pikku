---
'@pikku/core': patch
---

`MissingServiceError` now answers 501 (not implemented) instead of 500: the app is not set up for what was asked, which is not a server fault.
