---
'@pikku/addon-changes-cli': patch
---

`@pikku/addon-changes-cli/intake` has `websiteReference`, a website reference whose `gather` runs `pikku ui pages capture` itself and waits for it, and the intake gates a website brings: the capture check, the plan's structure, evidence and shape, and a model reading the plan after those. The capture check no longer fails a real capture on a sitemap that lists dead addresses, accepts AVIF, ICO, BMP and doctype SVG pictures, and leaves short pages out of the text-ratio check. `pikku changes file --plan-id` finds its earlier changes in a queue of any length and reads only a body's last line as the id.
