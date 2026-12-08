---
'@pikku/inspector': minor
---

The native-inspector wrapper now lives here, under `@pikku/inspector/native`: `inspect`, `InspectorSession`, the source helpers, the wire protocol (with its JSON Schemas at `@pikku/inspector/protocol/*.json`) and the Zod converter script. It never picks an engine: the caller hands it a binary with `setInspectorBinary(path)`, and `locateBinary` is the lookup (environment variable, `prebuilt/`, `bin/`, beside the executable) an engine package uses to say where its binary is. Getting the types no longer needs `@pikku/inspector-go`.
