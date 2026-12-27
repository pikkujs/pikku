---
'@pikku/cli': patch
---

A backend's generated SDK stays readable while it is generated again. `pikku all` and `pikku dev` used to delete `.pikku/sdk/<backend>/` and write it anew, so a frontend or a scenario run that read it at that moment failed with "No such file or directory". Files are now replaced one by one, and only when they changed.
