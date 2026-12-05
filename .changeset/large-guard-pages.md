---
'@pikku/guard': patch
---

Accept multi-megabyte pages in standalone scrubbing. Cap the cleaned string rather than discarding ordinary large pages or truncating markup before it has been fully scrubbed. The middleware keeps its stricter input default.
