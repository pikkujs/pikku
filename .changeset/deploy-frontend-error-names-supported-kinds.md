---
'@pikku/cli': patch
---

`pikku deploy plan` and `apply` now say which frontend kinds the chosen provider supports when a frontend's kind is not one of them (or that the provider hosts no frontends), so the error names what to change instead of only what is missing.
