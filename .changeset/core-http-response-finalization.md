---
'@pikku/core': patch
---

Keep multiline SSE messages together. Report sent headers on Fetch responses through the optional `headersSent` property. Avoid issuing analytics cookies after that point and appending duplicate cookies on repeated conversions. Omit wildcard CORS headers on credentialed requests without a concrete origin.
