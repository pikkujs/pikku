---
'@pikku/cli': patch
---

`pikku all` writes scopes and roles again after its scaffolds, so the first build of a fresh checkout includes those of a scaffolded addon such as admin. They were left out until a second build, and granting one failed.
