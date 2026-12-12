---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A DSL workflow no longer stops early at compile-time shapes the graph dropped. An `if`, `switch` or `try` that is the last statement of an `if` arm now continues to the statements after the outer `if`; before, the run ended inside the inner construct. A `try` block no longer runs the statement after it a second time. Two different `workflow.do`, `sleep`, `waitFor` or inline steps that share a step name are now PKU641 ("step name 'X' is used by more than one workflow.do ... step names must be unique"), because the name is the graph node id and the second call site's missing `next` ended the run. The same call site run once per item of a loop is unaffected. The compiled graph meta changes for workflows with a `try` that is followed by a step, so their `graphHash` changes.
