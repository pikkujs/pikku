---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/inspector-rs': patch
---

`pikku doc` lists the methods of a service again, such as `getUploadURL` on `ContentService`, and `do` on `TypedWorkflow`. The Rust inspector had been leaving both out.

The core services, table declarations, agent input and key pairs now say what each key is for, and `defineTables`, `defineServiceAccount`, `getAttention` and `refreshAttention` come with an example.
