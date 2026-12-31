---
'@pikku/cli': patch
---

`pikku dev` and `pikku watch` no longer rebuild because of files a pass wrote itself. `versions.pikku.json` and the plugin cache in an emails package's `project.inlang/cache` counted as source changes, so each pass started the next one and the app kept reloading.
