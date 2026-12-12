---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A `pikkuWorkflowGraph` node's `recover` (a node id, a list of ids, or `'ignore'`) and `compensate: false` now reach the compiled graph meta. The compilers read `onError` instead, a key `pikkuWorkflowGraph` never declared, so neither made it from source into the meta the runtime reads. The `onError` alias is gone, and, like any unknown config key, it is ignored without a diagnostic: rename it to `recover`. A node reached only by recovery is no longer an entry node. A node key written as a computed string (`['send welcome']: 'emailSend'`) is read as the same key as the quoted form; before, the node was dropped and its predecessors pointed at a node that did not exist. The compiled meta changes for graphs that use these, so their `graphHash` changes.
