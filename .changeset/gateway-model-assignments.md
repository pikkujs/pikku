---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/skills': patch
---

Hosts can supply an `AIGatewayService` for persistent model assignments. `KyselyAIGatewayService` seeds missing aliases, keeps operator edits across restarts and rejects stale revisions. `pikku db generate` includes the assignment and usage tables independently when an app reaches `aiGatewayService` or `aiGatewayUsageService`.
