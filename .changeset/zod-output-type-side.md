---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A function's Zod `output` is now typed from the schema's output side. A field with `.default()` or `.prefault()` is required there, as it is in `z.output`, where before it was printed optional (the input side). A workflow step that returns the result of `workflow.do(...)` now matches the function's own output type. Inputs are unchanged.
