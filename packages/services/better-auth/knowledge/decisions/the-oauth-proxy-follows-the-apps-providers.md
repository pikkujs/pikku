---
type: decision
title: The OAuth proxy follows the app's providers
description: The app decides which providers exist; a host's proxy routes only those holding its placeholder secret that the stage lists, and a stage carrying part of the proxy configuration fails at boot
tags: better-auth, oauth, proxy, configuration
---

# The OAuth proxy follows the app's providers

`oauth-proxy.ts` turns sign-in through a host's OAuth proxy on or off for a stage.
A host configures it with `OAUTH_PROXY_SECRET` (a secret), `OAUTH_PROXY_URL`,
`OAUTH_PROXY_PROVIDERS` and an optional `OAUTH_PROXY_KEY_ID`, and gives each
proxied provider's secret the host's client id with the placeholder client secret
`oauth-proxy`. The real client secret stays on the proxy.

- **The app decides.** A provider the app does not configure is never added.
- **Only a placeholder is proxied.** A listed provider goes through the proxy when
  its client secret is the placeholder. One with its own credentials is left
  alone, so a developer's own values win simply by being the ones the app reads.
- **A placeholder never accepts a raw ID token,** listed or not: its client id is
  shared between every stage the host serves. A oneTap plugin that would trust it
  is refused. One that is not listed is turned off, since it cannot sign anyone in.
- **A provider that restricts sign-up is not proxied.** Better Auth takes
  `disableSignUp` and `disableImplicitSignUp` from the proxy's hand-back, so
  proxying such a provider would sign up people the app refuses.
- **Only proxied providers see the proxy.** Better Auth's plugin reroutes every
  provider, so its sign-in hooks are limited to the proxied ones, and a hand-back
  is accepted only for one of them.
- **Partly set is a boot failure.** A sign-in button that silently does nothing is
  worse than a boot failure that names what is missing. The proxy is off when
  neither the URL nor the provider list is present, or the list is `none`. The
  secret alone is not a signal, since schema tooling answers every secret read
  with a made-up value.

It used to add every listed provider itself and refuse one the app also
configured, so an app that offered GitHub sign-in could not start on a stage that
proxied GitHub.

**What this rules out:** a host adding a sign-in method an app never asked for,
and the proxy taking over a provider running on the app's own credentials.
