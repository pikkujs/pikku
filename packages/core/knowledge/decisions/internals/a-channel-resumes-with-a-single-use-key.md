---
type: decision
title: A channel resumes with a single-use key
description: A reconnect reauthenticates, changes ownership on the stored channel and rechecks subscriptions. The public channel ID alone grants no access.
tags: core, channel, realtime
---

# A channel resumes with a single-use key

Two tabs may share a user ID and still own distinct channel state. A local
WebSocket server can retain that distinction over a brief transport loss.
The SDK keeps a private key per channel. The existing connect middleware
runs to completion first. A key can prove ownership only after the server
has authenticated a specific login and checked it against the session store.
A user ID alone can refer to multiple logins.

`ChannelStore` already owns channel state and the association with the user.
The existing channel record also carries the hash of the key bound to the
login and opening resource, the deadline and the inputs needed to reauthorize
subscriptions. No second copy of the channel state is necessary.

The key hash doubles as the ownership check. An atomic update rotates the
hash once. Old state writes, heartbeat updates and final cleanup must match
the current hash. Only the owner that conditionally deletes the channel runs
the final disconnect hook. Backends may retain an expired row briefly to let
the owner finish cleanup. The claim itself always checks the deadline.

The local channel owns the heartbeat even when resumption is off. Native
WebSocket pings reach idle clients without entering application traffic.
Each incoming message or pong moves the expiry deadline. Recovery uses
that same deadline because a crashed process may never see a close event.
The server coalesces activity writes. It reconstructs subscriptions from their
inputs under the new session and accepts only the original topic. Replaying
missed events requires an application-specific history.

See [state per socket](channel-state-is-per-socket-session-state-is-per-user.md)
and [the upgrade session](../security/a-channel-lifecycle-acts-as-the-socket-upgrade-session.md).
