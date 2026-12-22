---
'@pikku/ai-vercel': patch
'@pikku/skills': patch
---

Opt into request-scoped language model accounting with `VercelAgentRunner.withMetering`. Capture cache, reasoning and cost evidence on buffered and streamed V4 calls, disable SDK retries on these calls and await one settlement per authorized attempt. Existing runners keep their provider and cost behavior.

Verify raw provider terminal frames before releasing tools, preserve absent counter breakdowns and accept an optional local input measurement and request deadline.

Document fenced recovery and signed, replay-safe delivery for AI accounting hosts.

Document standalone routing, scoped management and single-writer rollback.
