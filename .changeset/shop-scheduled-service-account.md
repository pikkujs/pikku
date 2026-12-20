---
"@pikku/core": patch
"@pikku/cli": patch
"@pikku/better-auth": patch
"@pikku/inspector": patch
"@pikku/inspector-go": patch
"@pikku/inspector-rs": patch
"@pikku/skills": patch
"@pikku/addon-admin": patch
"@pikku/addon-broker": patch
"@pikku/connectors": patch
---

Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
