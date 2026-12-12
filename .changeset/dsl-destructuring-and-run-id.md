---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

A `pikkuWorkflowFunc` or `pikkuScenario` body can destructure its input (`const { orderId, customer: { id } } = data`, or the same pattern in the input parameter) and an awaited step result (`const { total } = await workflow.do(...)`). A destructured name compiles as the path it names (`data.orderId`, the step result's `total`), and a null or undefined object throws the `TypeError` at the statement, as the body does. Defaults, rest elements, array patterns, `let`/`var`, computed keys, binding `workflow`/`scenario`, destructuring any other value and destructuring inside a parallel body are refused with PKU641.

`workflow.runId` and `workflow.name` (`scenario.runId`/`scenario.name` in a scenario) can be read in a DSL body; they compile to `["wire","runId"]` and `["wire","name"]`, which every run's wire now exposes without a wire extension, and graph-to-dsl prints them back.
