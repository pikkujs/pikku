---
'@pikku/core': patch
---

Keep credential reads on a wire consistent when a provider fails. Concurrent readers receive the same error. A later read can retry without reusing a partial result. Manual assignments made during a load take precedence.
