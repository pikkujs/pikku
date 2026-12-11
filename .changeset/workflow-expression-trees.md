---
'@pikku/inspector-go': patch
'@pikku/core': patch
---

A DSL workflow's compiled graph now carries every value its body computes, as expression trees: conditions, assignments (`=`, `+=`, `++`, `.push`, `obj.a = ...`), step inputs and names, loop sources and return values. Loop bodies keep their assignments and branches, a local variable is no longer read as an input field of the same name, and `throw new Error(...)` compiles to a fail step. `@pikku/core` gains the evaluator for those trees.
