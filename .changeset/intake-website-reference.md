---
'@pikku/harness': patch
---

`@pikku/harness/intakes/website` holds the website intake: `websiteReference` (its `gather` runs `pikku ui pages capture` itself and waits for it), the capture check, and the gates and rules for the plan made from the capture (evidence, shape, and a model reading the plan after those). The capture check no longer fails a real capture on a sitemap that lists dead addresses, accepts AVIF, ICO, BMP and doctype SVG pictures, and leaves short pages out of the text-ratio check.
