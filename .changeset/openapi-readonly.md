---
'@pikku/openapi-parser': patch
---

A function generated from an OpenAPI `GET` or `HEAD` is now `readonly`. Every other method stays a write. A read-only session can call them, and an agent does not have to ask first.
