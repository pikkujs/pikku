---
'@pikku/core': patch
'@pikku/schema-cfworker': patch
---

Build function services once, reuse session callbacks and skip channel middleware lookup on calls without a channel. Let read-only validators reuse clean JSON while keeping a separate input copy for validators that may write defaults.
