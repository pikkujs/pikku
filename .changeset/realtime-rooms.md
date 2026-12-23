---
'@pikku/core': patch
'@pikku/skills': patch
'@pikku/fetch': patch
---

Add optional authenticated collaboration rooms to Pikku Realtime with transient presence, versioned operations, retry receipts and application-defined storage and conflict handling. The optional fourth callback on `subscribeToSSE` refreshes a view as soon as the stream opens.
