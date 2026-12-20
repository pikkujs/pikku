---
'@pikku/cli': patch
'@pikku/skills': patch
---

Recognize workspace addons and the configured main package during validation. Set `validate.profile` to `"platform"` on infrastructure workspaces and standalone services to check their own service contracts while keeping hosted app conventions on apps. Check dependencies against actual imports and resolve shared translation packages.
