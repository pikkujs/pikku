---
'@pikku/better-auth': patch
---

The OAuth proxy no longer reads a provider's client secret to decide what to proxy. A provider the app configures and the host lists in `OAUTH_PROXY_PROVIDERS` goes through the proxy, and the host leaves out any provider where the developer's own credentials are in use. `OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET` is removed, and an unlisted provider is no longer turned off.
