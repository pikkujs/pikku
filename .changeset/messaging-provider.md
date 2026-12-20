---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/code-edit': patch
'@pikku/skills': patch
---

Move the email singleton to messaging.email. Update service declarations, auth callbacks and allowShadowedServices to use messaging. Add typed message definitions and provider-specific renderers.
