---
'@pikku/kysely': patch
---

`KyselyIncidentStore` writes only what changed. A group's history is kept in chunks in `pikku_incident_entry`, where one row used to hold it all and was rewritten on every outcome.
