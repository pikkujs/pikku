---
'@pikku/cli': patch
'@pikku/skills': patch
---

Reject raw SQL assets in addons by default. Allow an explicit opt-in for database features outside defineTables and check each statement before export and distribution.
