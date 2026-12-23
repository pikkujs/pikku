# Realtime

Read `pikku-realtime` first. Trace a message from connection setup to its final delivery and cleanup. Apply the relevant checks to the advertised contract.

## Ownership and authentication

- Follow the existing channel ID and its user association through `ChannelStore`, `pikkuUserId` and `sessionStore`. Where is the live login checked? Flag a parallel session snapshot, recovery store or extra identity that can diverge. Distinguish two tabs, a replacement transport and a new login by the same user.
- Trace normal upgrade middleware and `onConnect` before a recovery key can grant access. Check a key alone, another user, a changed tenant or resource, a new `sessionId`, logout and expiry. Verify missing prerequisites have the documented fallback and revoked access stays closed. Check the original owner's state after a rejected attempt.
- Check key rotation, storage, URLs and logs. Race two claims. Only one can recover the old channel. Try late state writes, refreshes and cleanup from the displaced owner. Check the atomic condition on each backend, including expiry at the boundary.
- Recheck subscription permissions on reconnect. Unsubscribe or revoke a topic, publish again and check who receives it. Test sends and incoming messages after revocation, including an idle socket at the next check. Keep personal profile data out of presence when only IDs are required.

## Lifecycle

- With `resume: false`, run two ordinary sockets. Withhold pongs on one. Does only that peer close? Does a responsive client work without the SDK? Check native ping and pong frames stay out of handlers, and an active text or binary sender avoids idle pings.
- Verify heartbeat timing independently of recovery. Only confirmed inbound activity extends the deadline. Sending a ping, dropping the transport or restarting a process must not buy another timeout. Check disabled heartbeat, invalid intervals and unsupported transports.
- With recovery enabled, compare a network interruption, explicit leave, timeout and server restart. Verify ID, state, authorized subscriptions, timer disposal and final disconnect ownership. Test a shared store across hosts and a fresh connection on unsupported serverless transports. Separate state recovery from replay of missed messages.
- For rooms, verify membership follows the intended connection. Check per-member locations, cursor and lock ownership across tabs, expiry, leave and reconnect. Verify a stale connection cannot release another owner's lock. Check slow recipients, fan-out and backend calls per message and per idle interval.
