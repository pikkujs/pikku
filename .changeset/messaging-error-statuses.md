---
'@pikku/core': patch
---

The generated messaging functions answer 400, 403, 404, 409 or 413 for a bad request, a missing grant, an unknown delivery, a conflict or an oversized message. They used to answer 500.
