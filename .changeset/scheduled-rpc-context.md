---
'@pikku/schedule': patch
---

Preserve the caller's session and trace when a delayed in-memory RPC runs. Inputs and sessions must support the Node serialization API. Binary views are copied when scheduled and Node buffers retain their type. Inspecting a task or editing the original input leaves its pending call unchanged.
