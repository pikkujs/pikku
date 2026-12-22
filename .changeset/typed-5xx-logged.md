---
'@pikku/core': patch
---

An HTTP error mapped to a 5xx status is now logged with `logger.error`. The client only gets the generic message and an error id, so the cause of a `ServiceUnavailableError` or `BadGatewayError` was recorded nowhere. This includes the 503 a disabled feature answers, so error-rate alerts may see more lines. The error id of an unmapped error moves from `logger.warn` to `logger.error`, beside its message.
