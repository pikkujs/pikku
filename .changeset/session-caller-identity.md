---
'@pikku/core': patch
'@pikku/skills': patch
---

Breaking change. Every session now requires a non-blank string `userId`, including service accounts. `orgId` remains optional. Update session mappers, middleware, stored sessions and fixtures. Anonymous callers can still use sessionless functions without a session.
