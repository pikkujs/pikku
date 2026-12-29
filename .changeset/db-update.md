---
'@pikku/cli': patch
'@pikku/migrator-sql': patch
'@pikku/skills': patch
---

Add `pikku db update`: compare the declared tables with the configured database and apply the difference to it in one transaction, with no migration files. A refusal or an unapproved drop leaves the database as it was.
