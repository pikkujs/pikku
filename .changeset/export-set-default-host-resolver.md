---
'@pikku/core': patch
---

`@pikku/core/safe-fetch` exports `setDefaultHostResolver`, so a host can install its own DNS resolver for `safeFetch` without a patch to the package's `dist`.
