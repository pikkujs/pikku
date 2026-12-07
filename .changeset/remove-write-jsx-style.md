---
'@pikku/code-edit': patch
'@pikku/inspector-go': patch
---

Remove `writeJsxStyle` and `JsxStyleError` from `@pikku/code-edit`, and the `writeJsxStyle` helper from `@pikku/inspector-go` and the `pikku-inspect` binaries. Callers write Tailwind classes themselves, with `readJsxProps` and `writeJsxProp` still available for literal props.
