---
'@pikku/cli': patch
---

Add `pikku backend new <name>` for a frontend-only workspace. The first server gets a shared SQLite functions package and subsequent servers select functions tagged with their names. Add `pikku enable auth --providers google,email-password` for backend-only Better Auth setup and `pikku enable analytics` for event ingestion. Repeated enable commands preserve existing scaffold options.

Every `pikku enable` command now prints integration and verification steps on setup and repeat runs. Run `pikku enable auth` without provider flags to review a CLI-managed configuration.
