---
'@pikku/core': patch
'@pikku/cli': patch
---

Changing who else gets a message no longer blocks deliveries still waiting for the other destinations of that route. Studio gets messaging scopes only from the functions the messaging scaffold generates, never from your own functions or a wired addon.
