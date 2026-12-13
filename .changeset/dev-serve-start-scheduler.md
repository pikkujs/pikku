---
'@pikku/cli': patch
'@pikku/schedule': patch
---

`pikku dev` and `pikku serve` now start the scheduler, so a wired cron task runs locally as it does in a standalone deploy. They created it but never started it, so scheduled tasks never ran and Studio's Schedules screen showed no history. Starting the in-memory scheduler twice no longer runs every task twice, so an app that already starts it in its own lifecycle keeps working.
