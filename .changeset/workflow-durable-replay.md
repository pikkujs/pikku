---
'@pikku/core': patch
'@pikku/cloudflare': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/skills': patch
---

Keep queued workflows resumable through dispatch failures, preserve successful results when a wake fails, and wait for outstanding retries. Cancelled runs skip queued forward work. Compiled workflows honor `compensate: false`, distinguish literal and generated step names, and reject approvals received at or after their deadline. Step errors retain their name, message, code and status on replay.
