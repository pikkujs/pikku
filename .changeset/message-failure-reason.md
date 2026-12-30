---
'@pikku/core': minor
'@pikku/skills': patch
---

A message that did not reach a recipient keeps the reason, as a fixed code in `reason` and in its history, never the provider's own text. A provider that knows nothing was sent throws `MessageNotSentError`: the delivery is then `failed` and can be retried, also where the provider cannot deduplicate.
