---
'@pikku/addon-admin': patch
---

List Users works on Postgres when user ids are `uuid` or `serial` columns. It compared every id with the text `pikku-platform`, which those columns refuse. The platform principal is now left out by its reserved `.internal` address, whatever its id.
