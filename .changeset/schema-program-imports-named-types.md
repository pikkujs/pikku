---
'@pikku/inspector-go': patch
---

The schema program now imports every declared input and output type by name, instead of finding it only when some other imported file happened to import its file. A cold `pikku all` on an addon such as `pikku-admin` (whose `#pikku/addon/function` barrel does not exist until the first pass writes it) no longer reports PKU463 for 8 contracts whose schemas were then generated on the second pass. The Rust inspector gets the same change so the two stay identical.
