---
'@pikku/core': patch
---

The default `cors()` allowed request headers now include `x-pikku-frame`, which a dev client adds when a host page shows the app in a named iframe, so the cross-origin preflight for it passes.
