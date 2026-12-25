---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

`import css from './styles.css?inline'` no longer stops `pikku all` with PKU465 when the stylesheet is there. The check for imports that resolve to nothing now ignores a bundler's `?query` when it looks for the file.
