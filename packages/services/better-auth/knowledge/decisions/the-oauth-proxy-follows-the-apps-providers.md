---
type: decision
title: The OAuth proxy follows the app's providers
description: The app decides which providers exist; a host's proxy routes the ones the app configures that the host lists, and a stage carrying part of the proxy configuration fails at boot
tags: better-auth, oauth, proxy, configuration
---

# The OAuth proxy follows the app's providers

`oauth-proxy.ts` turns sign-in through a host's OAuth proxy on or off for a stage.
A host configures it with `OAUTH_PROXY_SECRET` (a secret), `OAUTH_PROXY_URL`,
`OAUTH_PROXY_PROVIDERS` and an optional `OAUTH_PROXY_KEY_ID`, and stores each
proxied provider's secret as the host's client id with a client secret that is
not the real one. The real client secret stays on the proxy.

- **The app decides.** A provider the app does not configure is never added.
- **The host's list decides.** A provider goes through the proxy when the app
  configures it and the host lists it. Pikku never reads the client secret's
  value. The host lists a provider only where its own credentials are the ones in
  use, so a developer's own credentials win by being left off the list.
- **A proxied provider never accepts a raw ID token:** its client id is shared
  between every stage the host serves. A oneTap plugin that would trust it is
  refused.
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
