---
"@pikku/core": patch
"@pikku/cli": patch
"@pikku/inspector": patch
"@pikku/skills": patch
---

Allow an addon to define a named primitive backed by its own registration service. The compiler discovers exported values and emits lazy imports. Hosts choose trusted provider namespaces per addon instance using wireAddon registrations.
