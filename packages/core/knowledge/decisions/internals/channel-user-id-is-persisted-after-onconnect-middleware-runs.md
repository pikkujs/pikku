---
type: decision
title: A channel's user id is persisted only after onConnect middleware has run
description: The channelId to pikkuUserId mapping is written post-onConnect, because auth middleware is what establishes the session
tags: channel
---

# A channel's user id is persisted only after onConnect middleware has run

`runChannelConnect` in
`packages/core/src/wirings/channel/serverless/serverless-channel-runner.ts`
reads `userSession.getPikkuUserId()` and calls `channelStore.setPikkuUserId`
_after_ `runChannelLifecycleWithMiddleware` has executed the `onConnect`
lifecycle, not before.

For an HTTP upgrade, local and serverless connections both run the `*` HTTP
middleware before opening. If the middleware stops before `next()`, the
runner leaves the channel unregistered. A provider returning HTTP keeps the
middleware's rejection status or receives 403 if none was set. Providers
that use `bubbleErrors` receive a rejection they can use to close the socket.

The upgrade may establish the caller with `setInitialSession`. This does
not write a new session to storage. The connect hook sees the validated
opening data and can still change or clear the session. When there is no
hook, the runner resolves the user from the upgrade session. Each later
invocation looks up that user in `sessionStore` to get the current session.

That lookup returns the user's own session, which can hold more than the
credential that opened the socket, such as a token limited to a few scopes.
So the id is kept only when the session stored at connect grants no more:
its scopes are covered by the connecting session, it is not writable when the
credential is readonly, and the user, organization, service account, virtual
user and impersonation match. Otherwise a warning is logged and later messages
run without a session. The check runs once, at connect: after it passes, later
changes to the stored session apply to the socket.

Registering before the hook makes channel state available during connect.
A failed setup or hook removes its registration. An unsuccessful duplicate
registration must leave the existing connection alone. The serverless host
owns the actual upgrade because a Fetch `Response` cannot represent status 101. A failed connect uses the supplied Pikku HTTP response.
