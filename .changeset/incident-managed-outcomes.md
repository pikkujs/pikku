---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/skills': patch
---

Allow supervisors to assign a fresh HTTP outcome producer per boot. Recorded HTTP roots carry a completion sequence so incident recovery checks can detect dropped exports.

Allow a Kysely incident store to share its caller’s transaction so a deployment binding and the incident commit together.
