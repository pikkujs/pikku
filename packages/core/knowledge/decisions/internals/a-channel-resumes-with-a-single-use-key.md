---
type: decision
title: A channel resumes with a single-use key
description: A reconnect reauthenticates, claims a versioned checkpoint and rechecks subscriptions. The public channel ID alone grants no access.
tags: core, channel, realtime
---

# A channel resumes with a single-use key

Two tabs may share a user ID and still own distinct channel state. A local
WebSocket server can retain that distinction over a brief transport loss.
The SDK keeps a private key per channel. A claim requires both fresh upgrade
authentication and proof of the key bound to the identity and opening resource.

Each checkpoint swap compares the previous version, including during key
rotation, state changes, heartbeat writes and final cleanup. Delayed writes
and closes from the previous transport therefore cannot replace the new
owner's checkpoint. A shared store makes a claim possible on a different host.

Only the owner that conditionally deletes the checkpoint runs the final
disconnect hook. A missing row could mean a newer owner has already left.
The store retains uncollected rows for up to two timeout intervals before
backend cleanup so the live owner has time to claim cleanup at expiry.
This retention never extends the resume window.

The timeout starts at the last confirmed activity. A crashed process may
never see a close event. The server sends a ping only on idle connections
and coalesces activity writes. It reconstructs subscriptions from their
inputs under the new session and accepts only the original topic. Replaying
missed events requires an application-specific history.

See [state per socket](channel-state-is-per-socket-session-state-is-per-user.md)
and [the upgrade session](../security/a-channel-lifecycle-acts-as-the-socket-upgrade-session.md).
