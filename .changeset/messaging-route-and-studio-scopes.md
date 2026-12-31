---
'@pikku/core': patch
'@pikku/cli': patch
---

Changing who else gets a message no longer blocks deliveries still waiting for the other destinations of that route, for messages queued after this update. Studio gets the messaging scopes to read, configure and retry only when the app has the functions the messaging scaffold generates. An addon function that requires a `messaging` scope no longer gives Studio that scope, so calling it from Studio can now be a 403.
