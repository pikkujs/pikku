---
'@pikku/core': patch
---

Keep token totals on streaming agent runs without conversation storage. Include middleware's final text when scoring a reply, fail the run on a rejected flush or initial message write, and deliver completion once after the run is recorded.
