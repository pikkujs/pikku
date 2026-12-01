---
'@pikku/cli': patch
'@pikku/skills': patch
---

The site capture waits and asks again when a site answers 429 or 503, and keeps
a sitemap page that stays refused, so a rate limit no longer drops pages.
