---
'@pikku/better-auth': patch
---

An app that configures a sign-in provider now works on a stage whose host proxies it. A provider in `socialProviders` holding the host's placeholder client secret (`oauth-proxy`, exported as `OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET`) and listed in `OAUTH_PROXY_PROVIDERS` signs in through the proxy; before, this failed with "which the app also configures". A provider with your own credentials is left alone, even when listed.

**Breaking:** the proxy no longer adds providers the app does not configure. `OAuthProxyConfig.providers` is now the list of provider ids, and `resolveOAuthProxyConfig` no longer reads their secrets or refuses unknown ids. A proxied provider asks for your scopes, so a host that allows only identity scopes refuses wider ones, and the host reads the profile, so `mapProfileToUser` and `getUserInfo` overrides do not apply. A provider that sets `disableSignUp` or `disableImplicitSignUp` is not proxied, and a placeholder provider that is not proxied is turned off.
