---
'@pikku/core': patch
'@pikku/skills': patch
---

Validate recovery defaults and reject invalid policy fields or rates that round to zero. A malformed recovery condition from an older snapshot leaves the incident open for human review.
